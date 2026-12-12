# FaceSwap Local 📱

Versión **sencilla** del intercambio de caras que funciona **por completo en el navegador** (también en el teléfono). No hay servidor: las fotos nunca salen del dispositivo.

1. Descarga los modelos (una sola vez, ~525 MB; quedan guardados en el navegador).
2. Añade 1–5 fotos tuyas.
3. Elige la foto de la escena y toca las caras que quieres cambiar.
4. **Crear montaje** → mantén pulsado el resultado para ver el original → Guardar / Compartir.

## Cómo funciona

| Paso | Modelo | Tamaño |
|---|---|---|
| Detección de caras + 5 puntos | `scrfd_2.5g` | 3 MB |
| Identidad (embedding ArcFace, media de tus fotos) | `arcface_w600k_r50` | 174 MB |
| Intercambio de cara 128 px (o 256 px con "pixel boost") | `inswapper_128_fp16` | 278 MB |
| Oclusiones: lo que tapa la cara (botellas, vasos, manos…) queda por delante | `xseg_1` | 70 MB |

- **ONNX Runtime Web (WebAssembly)** dentro de un Web Worker, así la interfaz no se bloquea. Con las cabeceras COOP/COEP usa hasta 4 hilos.
- Alineación, máscara de cara (elipse + rampa de frente), igualación de tono en Lab y pegado de vuelta: puerto en JS de `backend/app/pipeline` (`src/worker/imaging.ts`).
- Los modelos se sirven **desde el mismo dominio** partidos en trozos de 40 MB (GitHub no envía cabeceras CORS) y se guardan con la Cache API. Si el navegador no deja guardarlos (modo incógnito), se usan desde memoria y se vuelven a descargar la próxima vez.
- **Respetar lo que tapa la cara** (activado por defecto): XSeg analiza la escena original y quita de la máscara lo que está delante de la cara, para que la cara nueva no se dibuje encima de una botella o una mano. Quien ya tenía los modelos solo descarga los 70 MB nuevos.
- El PNG resultante lleva un chunk de texto `AI-Generated`.

Comparado con el estudio completo (`backend/` + `frontend/`) **no hay** restauración GFPGAN, segmentación BiSeNet, vídeo ni varias identidades a la vez: es más rápido de poner en marcha pero la calidad es algo menor.

### Rendimiento orientativo

En un ordenador (4 hilos): ~4 s en calidad *Rápida* y ~11 s en *Alta*, incluida la carga de modelos. En un teléfono de gama media cuenta con 3–10× más. Teléfonos con poca RAM (≤ 3 GB) pueden cerrar la pestaña al cargar los modelos.

## Desarrollo

```bash
cd local
npm install            # copia también el runtime WASM a public/ort
npm run models         # descarga los modelos a public/models (≈525 MB)
npm run dev            # http://localhost:5173
npm run build && npm run preview
```

Para probarlo en el teléfono en tu red local: `npm run dev -- --host` y abre `http://IP-del-ordenador:5173`. Fuera de `localhost` sin HTTPS el navegador no ofrece la Cache API ni multihilo: funciona, pero más lento y sin guardar los modelos. En Vercel (HTTPS) va completo.

## Publicación en Vercel

El `vercel.json` de la raíz del repositorio ya está configurado: instala `local/`, descarga los modelos en el build (`scripts/fetch-models.sh`), compila y sirve `local/dist` con las cabeceras COOP/COEP. Solo hay que importar el repositorio en Vercel, sin tocar nada más.

> ⚠️ Usa la herramienta solo con el consentimiento de las personas que aparecen. Los modelos de InsightFace (inswapper, ArcFace) tienen licencia **solo para uso no comercial / investigación**.
