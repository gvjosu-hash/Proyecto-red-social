# Mueca 😜

**Cambia caras en fotos, GIFs y WebP animados**, por completo en el navegador (también en el teléfono). No hay servidor: las fotos nunca salen del dispositivo.

1. Descarga los modelos (una sola vez, ~595 MB; quedan guardados en el navegador).
2. Añade 1–5 fotos tuyas.
3. Elige la escena (foto, GIF o WebP animado) y toca las caras que quieres cambiar.
4. **Crear montaje / Crear GIF** → mantén pulsado el resultado para ver el original → Guardar / Compartir.

## Identidad

- **Nombre:** Mueca (un gesto, una cara… y lo que hacen los GIFs).
- **Colores:** coral `#FF6A4D` → ámbar `#FFC457` sobre tinta cálida `#100E0D`. Tokens en `src/index.css` (`brand-*`, `sun-*`, `ink-*`).
- **Logotipo:** cara con media sonrisa torcida (`src/components/Logo.tsx`, `public/icon.svg`).

## Cómo funciona

| Paso | Modelo | Tamaño |
|---|---|---|
| Detección de caras + 5 puntos (SCRFD 10g) | `retinaface_10g` | 17 MB |
| Identidad (embedding ArcFace, media de tus fotos) | `arcface_w600k_r50` | 174 MB |
| Intercambio de cara 128 px (o 256 px con "pixel boost") | `inswapper_128_fp16w` | 278 MB |
| Oclusiones: lo que tapa la cara (botellas, vasos, manos…) queda por delante | `xseg_1` | 70 MB |
| Segmentación facial: localiza los lentes de la escena | `bisenet_resnet_18` | 53 MB |

- **ONNX Runtime Web** dentro de un Web Worker. Si el dispositivo tiene **WebGPU** (Chrome/Edge en Android y escritorio, Safari 26+), el modelo de intercambio (≈90 % del tiempo) corre en la **GPU**; el resto, y todo cuando no hay GPU, en WebAssembly multihilo (hasta 4 hilos gracias a COOP/COEP).
- **Validación de la GPU:** algunos chips de móvil calculan mal con WebGPU (salía una "malla de colores"). Cada salida de la GPU se comprueba (correlación con el recorte original, textura y color); si no es plausible, Mueca abandona la GPU, repite en la CPU, avisa y lo recuerda en ese dispositivo. Interruptor manual en Ajustes. Para pruebas: `?gpu=off`, `?gpu=force`, `?gpu=broken` (simula una GPU defectuosa).
- `inswapper_128_fp16w` es el `inswapper_128_fp16` de FaceFusion transformado en el build (`scripts/fp16-weights-fp32-compute.mjs`): **guarda los pesos en fp16** (misma descarga) pero **calcula en fp32**, así funciona en GPUs sin soporte `shader-f16`.
- Alineación, máscara de cara, igualación de tono en Lab y pegado de vuelta: puerto en JS de `backend/app/pipeline` (`src/worker/imaging.ts`).
- **Conservar los lentes de la escena** (activado por defecto): BiSeNet localiza las gafas en la escena original y, dentro de esa zona, se recupera el original solo donde es claramente más oscuro que la cara nueva (montura y cristales oscuros); los ojos siguen siendo los tuyos. En animaciones solo se aplica a las caras que llevan lentes en el primer fotograma (≈ +10 % de tiempo).
- **Respetar lo que tapa la cara** (activado por defecto): XSeg analiza la escena original y quita de la máscara lo que está delante de la cara.
- Los modelos se sirven **desde el mismo dominio** partidos en trozos de 40 MB (GitHub no envía cabeceras CORS) y se guardan con la Cache API; las versiones antiguas se borran solas.
- El resultado lleva una marca de texto `AI-Generated` (chunk `tEXt` en PNG, comentario en GIF).

### GIF y WebP animados

- **Lectura** (`src/lib/anim.ts`): `ImageDecoder` (WebCodecs) cuando existe; si no (Safari), decodificadores propios: GIF con `omggif` y WebP desmontando el contenedor RIFF y decodificando cada fotograma con el navegador. Se respetan duraciones, transparencias y modos de borrado.
- Límite: **120 fotogramas** (si hay más se reparten, manteniendo la duración total) y **480 px** de lado.
- Las caras se eligen en el primer fotograma y se **siguen** solas en los demás. Para no perderlas (`locateFaces` en el worker):
  1. detección con umbral bajo (0,3) asociada a la posición anterior;
  2. si no aparece, nueva búsqueda con zoom alrededor de la última posición (caras pequeñas);
  3. si sigue perdida, **reidentificación** por parecido (ArcFace) con la cara elegida: vuelve tras salir de plano, quedar tapada o cruzarse con otra persona;
  4. huecos cortos (≤ 6 fotogramas) se rellenan interpolando la posición.
- **Fluidez:** *Completa* o *Ligera* (un fotograma de cada dos, misma duración, 2× más rápido; por defecto con más de 40 fotogramas).
- Los fotogramas **idénticos** al anterior (habituales en GIFs) se reutilizan sin recalcular.
- **Salida** (`src/worker/encode.ts`): GIF con `gifenc` (paleta por fotograma) o **WebP animado** montando el contenedor ANIM/ANMF a partir de fotogramas WebP del navegador (Chrome/Android/Edge/Firefox). Por defecto, el mismo formato que la entrada.
- Botón para **cancelar**; la pantalla no se apaga mientras trabaja (Wake Lock).

### Modo "Nuestro bebé"

Mezcla los rasgos de dos personas en la cara de un niño o niña. Es un juego, no una predicción real.

1. Se calcula la identidad ArcFace media de cada persona (hasta 3 fotos por persona): A y B.
2. Se mezclan: `P = normalize(w·A + (1−w)·B)`. El deslizador ofrece `w` entre 0.42 y 0.58. Fuera de ese rango domina una sola persona y aparecen rasgos de adulto, como la barba.
3. La identidad final de cada cara de la foto base es `normalize(0.75·P + 0.25·C)`, donde C es la propia cara del niño/a. Esa parte conserva los rasgos infantiles.
4. A partir de ahí es el mismo intercambio que el modo normal, así que también sirve un GIF como base.

Mueca no incluye fotos de niños, por licencias y por privacidad. Quien la usa sube la foto base: lo ideal es una foto de infancia de uno de los dos.

### Rendimiento orientativo

| | Foto (Rápida) | GIF 30 fotogramas |
|---|---|---|
| Ordenador, CPU 4 hilos | ~5 s | ~100 s |
| Teléfono con GPU (WebGPU) | segundos | ~1–2 min (estimado) |
| Teléfono sin GPU | 15–40 s | varios minutos |

El modelo de intercambio es el cuello de botella (~3 s por cara y fotograma en CPU vía WebAssembly). Teléfonos con poca RAM (≤ 3 GB) pueden cerrar la pestaña al cargar los modelos.

Comparado con el estudio completo (`backend/` + `frontend/`) **no hay** restauración GFPGAN ni varias identidades a la vez.

## Desarrollo

```bash
cd local
npm install            # copia también el runtime WASM a public/ort
npm run models         # descarga y prepara los modelos en public/models (≈595 MB)
npm run dev            # http://localhost:5173
npm run build && npm run preview
```

Para probarlo en el teléfono en tu red local: `npm run dev -- --host` y abre `http://IP-del-ordenador:5173`. Fuera de `localhost` sin HTTPS el navegador no ofrece la Cache API, WebGPU ni multihilo: funciona, pero más lento. En Vercel (HTTPS) va completo.

## Publicación en Vercel

El `vercel.json` de la raíz ya está configurado: instala `local/`, descarga y prepara los modelos en el build (`scripts/fetch-models.sh`), compila y sirve `local/dist` con las cabeceras COOP/COEP.

> ⚠️ Usa la herramienta solo con el consentimiento de las personas que aparecen. Los modelos de InsightFace (inswapper, ArcFace) tienen licencia **solo para uso no comercial / investigación**.
