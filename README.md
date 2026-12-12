# FaceSwap Studio

Aplicación web de **face swap con IA** de alta calidad: subes una imagen (o un vídeo corto), se detectan sus caras, asignas a cada una la identidad que quieras y el servidor genera el resultado con **InsightFace + inswapper_128 + GFPGAN**.

- **Frontend:** Next.js 15 (App Router) · TypeScript estricto · Tailwind CSS v4 · componentes estilo shadcn/ui (Radix) · Framer Motion · React Dropzone · Zustand
- **Backend:** FastAPI · Uvicorn · Celery + Redis · ONNX Runtime (CUDA o CPU) · InsightFace
- **Modelos:** buffalo_l (detección + ArcFace) · inswapper_128 · GFPGAN 1.4 / CodeFormer · BiSeNet (segmentación facial)
- **Infra:** Docker Compose (CPU por defecto, override para GPU NVIDIA)

> ⚠️ **Uso responsable.** Esta herramienta solo debe usarse con el consentimiento de las personas que aparecen. La API exige confirmar ese consentimiento en cada trabajo (`REQUIRE_CONSENT`), los PNG generados llevan metadatos `AI-Generated: true` y se puede añadir una marca de agua visible (`WATERMARK_TEXT`). Los modelos de InsightFace (buffalo_l, inswapper) tienen **licencia solo para uso no comercial / investigación**.

> 📱 **¿Quieres algo más sencillo?** La carpeta [`local/`](local/) es **Mueca**, una versión que funciona por completo **dentro del navegador del teléfono** (fotos, GIFs y WebP animados): sin servidor, sin Python, sin subir fotos a ningún sitio. Es la que publica Vercel. Ver [`local/README.md`](local/README.md).

---

## 1. Arquitectura

```
                  ┌──────────────────────────── navegador ─────────────────────────────┐
                  │  Next.js (Studio)                                                  │
                  │  Target | Viewport (bboxes, antes/después) | Face mapping + Calidad │
                  └───────────────┬────────────────────────────────────────▲───────────┘
                                  │ REST (JSON / multipart)                 │ polling /api/jobs/{id}
                                  ▼                                         │
┌──────────────────────── FastAPI (api) ─────────────────────────┐          │
│ /api/targets   subir + detectar caras (síncrono, ~0,3 s)       │──────────┘
│ /api/sources   crear identidad (1..N fotos → embedding medio)  │
│ /api/jobs      encolar swap → 202 + id                         │
│ /files/...     resultados y miniaturas (estáticos)             │
└──────┬──────────────────────────────┬──────────────────────────┘
       │ send_task("faceswap.run_job") │ lee/escribe
       ▼                              ▼
┌─────────────┐   ┌────────────────────────────────────────────┐
│ Redis       │──▶│ volumen compartido  /data/storage           │
│ (broker)    │   │  targets/<id>  sources/<id>  jobs/<id>/job.json │
└─────────────┘   └────────────────────────────────────────────┘
       │                              ▲ progreso + resultado
       ▼                              │
┌──────────────────────── Celery worker (GPU) ───────────────────┐
│ FaceSwapPipeline: detección → alineación → swap → máscara      │
│ → igualación de color → pegado → restauración (GFPGAN)         │
│ modelos ONNX cargados una vez por proceso (volumen /data/models)│
└────────────────────────────────────────────────────────────────┘
```

### Pipeline de IA (`backend/app/pipeline/`)

| Paso | Qué hace | Modelo |
|---|---|---|
| 1. Detección | Caras, 5 landmarks, edad/género, orden izquierda→derecha | SCRFD-10G (`buffalo_l/det_10g`) |
| 2. Identidad | Embedding ArcFace 512-D por foto; **media normalizada** si la identidad tiene varias fotos | `buffalo_l/w600k_r50` |
| 3. Alineación | Semejanza 5 puntos → plantilla ArcFace a 128·k px | — |
| 4. Swap | inswapper_128 con **pixel boost** (k = 1, 2, 4 → 128, 256, 512 px) | `inswapper_128.onnx` |
| 5. Máscara | Elipse + degradado en la frente + **segmentación facial** (solo piel, ojos, nariz, boca: el pelo que el modelo "inventa" no se pega) | `bisenet_resnet_34.onnx` |
| 6. Color | Igualación Lab (media/desviación) con la cara original dentro de la máscara | — |
| 7. Pegado | Afín inversa **solo en el rectángulo de la cara** (rápido con imágenes grandes) | — |
| 8. Restauración | Alineación FFHQ 512, GFPGAN o CodeFormer, mezcla con la cara sin restaurar | `gfpgan_1.4.onnx` / `codeformer.onnx` |

**Presets de calidad** (`pipeline.py → PRESETS`):

| Preset | Resolución del swap | Restauración | Igualar color | Tiempo* (CPU 4 hilos, 1 cara) |
|---|---|---|---|---|
| **Fast** | 128 px | — | — | ~3 s |
| **Balanced** | 256 px | GFPGAN 60 % | 50 % | ~4 s |
| **Ultra HD** | 512 px | GFPGAN 85 % | 50 % | ~10 s |

\* Medido en esta máquina de desarrollo sin GPU (imagen de 675×469). En una GPU NVIDIA moderna cada preset tarda del orden de décimas de segundo; el primer trabajo además carga los modelos (~5–15 s).

Todo es ajustable por trabajo desde *Ajustes avanzados* (resolución, GFPGAN/CodeFormer/ninguna, intensidad, color, suavidad del borde, máscara de región).

---

## 2. Estructura del proyecto

```
.
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI: routers, CORS, estáticos, limpieza periódica
│   │   ├── config.py            # Settings (pydantic-settings, variables de entorno)
│   │   ├── schemas.py           # contratos de la API
│   │   ├── worker.py            # Celery (tarea faceswap.run_job, precarga de modelos)
│   │   ├── api/                 # endpoints REST: targets, sources, jobs, system
│   │   ├── services/
│   │   │   ├── storage.py       # almacenamiento temporal (JSON atómico, TTL)
│   │   │   ├── media.py         # alta de targets (imagen/vídeo) e identidades
│   │   │   ├── jobs.py          # alta, cola, ejecución, PNG con metadatos IA
│   │   │   └── engine.py        # un pipeline por proceso
│   │   └── pipeline/            # ← IA pura (sin HTTP): reutilizable en scripts/webcam
│   │       ├── pipeline.py      # FaceSwapPipeline, presets, imagen y vídeo
│   │       ├── models.py        # registro de modelos (URL, licencia, descarga, sesiones ONNX)
│   │       ├── analyser.py      # detección + embeddings (InsightFace)
│   │       ├── swapper.py       # interfaz FaceSwapper + InSwapper (pixel boost)
│   │       ├── enhancer.py      # GFPGAN / CodeFormer
│   │       ├── parser.py        # segmentación facial BiSeNet
│   │       ├── blending.py      # máscaras, pegado, igualación de color
│   │       └── types.py
│   ├── scripts/download_models.py
│   ├── templates/               # imágenes de ejemplo opcionales (panel "Plantillas")
│   ├── tests/                   # pytest (pipeline falso + integración con modelos reales)
│   ├── requirements*.txt
│   └── Dockerfile               # CPU (ubuntu) o GPU (nvidia/cuda) por build-arg
├── frontend/
│   ├── src/app/                 # layout, página, estilos (tema oscuro)
│   ├── src/components/studio/   # Header, TargetPanel, Viewport, FaceMappingPanel,
│   │                            # QualityPanel, GeneratePanel, HistoryStrip, Dropzone
│   ├── src/components/ui/       # Button, Badge, Slider, Switch, Progress, Panel
│   ├── src/lib/                 # api.ts (cliente tipado), store.ts (Zustand), types.ts
│   └── Dockerfile               # Next.js standalone
├── docker-compose.yml           # redis + models (descarga) + api + worker + frontend
├── docker-compose.gpu.yml       # override GPU
└── .env.example
```

---

## 3. Puesta en marcha

### Requisitos

| | Mínimo | Recomendado |
|---|---|---|
| CPU / RAM | 4 núcleos, 8 GB | 8+ núcleos, 16 GB |
| GPU (opcional) | NVIDIA con 4 GB VRAM (CUDA 12, cuDNN 9) | 8+ GB VRAM (RTX 3060 o superior) |
| Disco | ~2 GB para modelos + imágenes Docker | — |
| Software | Docker 24+ con Compose v2 | + [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/install-guide.html) para GPU |

**Supuesto de hardware:** el código funciona igual en CPU y GPU (ONNX Runtime elige `CUDAExecutionProvider` si está disponible). En CPU la calidad es la misma; solo cambia la velocidad.

### Opción A — Docker (todo el stack)

```bash
cp .env.example .env              # opcional: ajusta puertos, TTL, marca de agua…
docker compose up --build         # CPU
# o con GPU NVIDIA:
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up --build
```

- Frontend: <http://localhost:3000> · API: <http://localhost:8000> · Docs OpenAPI: <http://localhost:8000/docs>
- El servicio `models` descarga los modelos (~1,3 GB) **una sola vez** al volumen `models`; `api` y `worker` arrancan cuando termina.
- Si el navegador accede desde otra máquina, define `NEXT_PUBLIC_API_URL` (URL pública del API) y `CORS_ORIGINS` antes de construir.

### Opción B — Desarrollo local (sin Docker, sin Redis)

```bash
# backend (Python 3.11–3.13)
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt          # o requirements-gpu.txt con CUDA
python scripts/download_models.py            # o déjalo: se descargan al primer uso
uvicorn app.main:app --reload --port 8000    # QUEUE_MODE=inline por defecto: sin Redis

# frontend
cd frontend
npm install
echo "NEXT_PUBLIC_API_URL=http://localhost:8000" > .env.local
npm run dev                                  # http://localhost:3000
```

Para probar la cola real en local: `redis-server`, luego `QUEUE_MODE=celery uvicorn …` y en otra terminal `QUEUE_MODE=celery celery -A app.worker worker --concurrency=1`.

### Opción C — Interfaz del estudio en Vercel + backend en tu servidor

El `vercel.json` de la raíz publica ahora **Mueca** (`local/`), que no necesita backend. Si prefieres publicar la interfaz de este estudio (que sí necesita el backend), cambia en Vercel → Settings → Build & Deployment:

- Install Command: `cd frontend && npm ci`
- Build Command: `cd frontend && NEXT_OUTPUT=export npm run build`
- Output Directory: `frontend/out`

Después:

1. Levanta el backend en una máquina con Docker (VPS o servidor con GPU, o tu ordenador) y publícalo con **HTTPS**: una página `https://…vercel.app` no puede llamar a un backend `http://` (contenido mixto). Para pruebas sirve un túnel, por ejemplo `cloudflared tunnel --url http://localhost:8000`.
2. En el backend añade el dominio de Vercel a `CORS_ORIGINS`, por ejemplo `["https://mi-app.vercel.app"]`.
3. Indica la URL del backend con la variable `NEXT_PUBLIC_API_URL` en Vercel, o escríbela en la pantalla *No hay conexión con el servidor de IA* (se guarda en ese navegador).

> En un móvil `localhost` es el propio móvil. Para probar en la misma Wi-Fi usa la IP del ordenador (`http://192.168.x.x:8000`) abriendo el frontend también por HTTP en esa IP.

### Tests

```bash
cd backend
pytest                                               # 11 tests sin modelos (pipeline falso); 2 de integración se saltan
REAL_MODELS_DIR=./data/models SAMPLE_SOURCE=yo.jpg SAMPLE_TARGET=escena.jpg pytest   # + integración real
```

El test de integración comprueba que, tras el swap, el embedding ArcFace de la cara resultante se parece a la fuente (similitud de coseno > 0,5) y mucho más que la cara original.

---

## 4. API REST

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/api/health` | Dispositivo (cpu/cuda), modo de cola, modelos disponibles, límites |
| `POST` | `/api/targets` | `multipart: file` → `TargetMedia` con las caras detectadas (bbox, score, miniatura, edad/género) |
| `GET` | `/api/targets` | Targets recientes |
| `GET` / `DELETE` | `/api/targets/{id}` | Detalle / borrar |
| `GET` | `/api/templates` | Plantillas del servidor (`backend/templates/`) |
| `POST` | `/api/targets/from-template` | `{ "name": "foto.jpg" }` → `TargetMedia` |
| `POST` | `/api/sources` | `multipart: files[] (1..10), name` → `SourceIdentity` (embedding medio) |
| `GET` | `/api/sources` · `DELETE /api/sources/{id}` | Biblioteca de identidades |
| `POST` | `/api/jobs` | `JobCreate` → `202 Job` (encolado) |
| `GET` | `/api/jobs/{id}` | Estado: `queued` · `running` (`progress`, `stage`) · `done` (`result_url`) · `error` |
| `GET` | `/api/jobs` · `DELETE /api/jobs/{id}` | Historial |

```jsonc
// POST /api/jobs
{
  "target_id": "3f2c…",
  "pairs": [{ "target_face_id": 0, "source_id": "a91b…" }, { "target_face_id": 2, "source_id": "c07d…" }],
  "quality": "balanced",                       // fast | balanced | ultra
  "options": { "enhancer": "codeformer", "pixel_boost": 4 },   // opcional
  "consent": true
}
```

Errores: siempre `{"detail": "mensaje legible"}` con 400 (validación), 404 (no existe o caducado), 413 (archivo grande) o 500.

---

## 5. Decisiones técnicas

1. **Pipeline aislado de la web.** `app/pipeline` solo recibe y devuelve arrays de NumPy. El worker, los tests y en el futuro un bucle de webcam usan exactamente el mismo código.
2. **ONNX Runtime directo para el swap y la restauración**, en vez de los envoltorios de InsightFace o GFPGAN en PyTorch. Así hay una sola dependencia de inferencia, CUDA o CPU con el mismo código, imágenes Docker mucho más pequeñas (sin PyTorch) y control total para el *pixel boost* y el pegado por región. InsightFace se usa solo para detección y embeddings (`FaceAnalysis`).
3. **Pixel boost.** inswapper trabaja a 128 px y una cara grande sale borrosa. El recorte alineado se toma a 256/512 px y se divide en sub-imágenes **entrelazadas** de 128 px; cada una es la cara entera desplazada sub-píxel. Se procesan por separado y se recomponen, lo que da detalle real a 256/512 px antes de GFPGAN.
4. **Máscara en tres capas:** elipse, degradado en la parte alta de la frente y segmentación BiSeNet de la cara *generada*. inswapper reproduce el nacimiento del pelo de la fuente, y pegarlo sobre la frente del target deja manchas. Con la segmentación solo se pega lo que es cara.
5. **Identidad a partir de varias fotos.** La media de los embeddings ArcFace normalizados da una identidad más estable con distintas poses y luces que una sola foto.
6. **Estado de los trabajos en el volumen compartido** (`jobs/<id>/job.json`, escrito de forma atómica), no en Redis ni en una base de datos. Funciona igual con Celery que con el modo `inline`, sobrevive a reinicios de Redis y deja Redis solo como broker. Para escalar a varios nodos basta con cambiar `storage.py` por S3 o MinIO y el estado por una base de datos.
7. **Worker con `concurrency=1` y `acks_late`.** Una GPU procesa un trabajo cada vez; si el worker muere, el trabajo vuelve a la cola. Para más rendimiento se añaden workers (uno por GPU).
8. **Detección síncrona en el API** (~0,3 s). El usuario ve las caras en cuanto sube el archivo. Lo pesado (swap y restauración) siempre pasa por la cola.
9. **Seguridad básica:** ids uuid4 validados (sin path traversal), límite de tamaño leído en streaming, tipos de archivo verificados decodificando, imágenes reescaladas a ≤ 4096 px, TTL de 24 h con limpieza periódica, usuario sin privilegios en los contenedores.

---

## 6. Hoja de ruta (el código ya está preparado)

- **Vídeo (beta ya incluido):** targets MP4/MOV/WEBM ≤ 15 s. Las caras se mapean en el primer fotograma y en cada fotograma se asocian por similitud ArcFace; el audio se conserva con ffmpeg. Pendiente: tracking temporal para evitar parpadeos y procesado por lotes en GPU.
- **Más modelos de swap** (HyperSwap, SimSwap, ghost…): añadir su `ModelSpec` en `pipeline/models.py` y una clase que implemente el protocolo `FaceSwapper` (`prepare_source` + `swap`); `FaceSwapPipeline.swapper()` la elige por nombre. Los presets referencian modelos por nombre.
- **Upscaling (Real-ESRGAN):** encaja como un paso más en `swap_faces` tras la restauración (los ONNX `real_esrgan_x2/x4` están en el mismo repositorio de assets).
- **Usuarios y créditos:** los endpoints están separados por recurso. Basta con añadir una dependencia de FastAPI (`Depends(current_user)`), un `owner_id` en los `meta.json`/`job.json` (o migrarlos a PostgreSQL) y descontar créditos en `create_job` según el preset.
- **Webcam en vivo:** `FaceSwapPipeline.swap_faces(frame, …)` ya procesa un fotograma. Falta un endpoint WebSocket o WebRTC que reciba fotogramas, detecte y aplique el swap con el preset `fast` sobre GPU.
- **NSFW / moderación:** punto de enganche natural en `media.create_target` antes de aceptar el archivo.

---

## 7. Modelos y licencias

| Modelo | Tamaño | Licencia | Fuente |
|---|---|---|---|
| buffalo_l | 280 MB | InsightFace: no comercial / investigación | github.com/deepinsight/insightface |
| inswapper_128 (+ fp16) | 530 MB | InsightFace: no comercial / investigación | facefusion-assets (GitHub Releases) |
| gfpgan_1.4 | 325 MB | Apache-2.0 | facefusion-assets |
| codeformer | 360 MB | S-Lab License 1.0 (no comercial) | facefusion-assets |
| bisenet_resnet_34 | 90 MB | MIT | facefusion-assets |

**inswapper_512** no se ha publicado; el *pixel boost* a 512 px es la alternativa práctica. Para uso comercial hay que sustituir los modelos de InsightFace por alternativas con licencia adecuada.

---

## 8. Problemas frecuentes

- **«Backend desconectado» en la cabecera:** el frontend no llega a `NEXT_PUBLIC_API_URL`. Revisa la URL (se incrusta al construir) y `CORS_ORIGINS`.
- **El primer trabajo tarda mucho:** está descargando o cargando modelos. Usa `docker compose logs -f models worker`.
- **La GPU no se usa:** `GET /api/health` debe mostrar `"device": "cuda"`. Comprueba `nvidia-smi` dentro del contenedor (`docker compose exec worker nvidia-smi`) y que usas el override GPU.
- **«No se detectó ninguna cara»:** caras muy pequeñas (< 30 px) o muy de perfil. Sube `DET_SIZE` a 1024 o baja `DET_THRESH`.
