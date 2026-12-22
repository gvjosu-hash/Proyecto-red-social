# Mueca 😜

**Cambia caras en fotos, GIFs y WebP animados**, por completo en el navegador (también en el teléfono). No hay servidor: las fotos nunca salen del dispositivo.

La pantalla de inicio es un menú: **Crear montaje**, **Nuestro bebé** y **Ajustes**. Cada opción se abre en una ventana flotante que guía paso a paso (el botón "atrás" del teléfono la cierra):

1. **Tu modelo**: agrega 1–5 fotos de tu cara y toca *Generar modelo*. Las fotos quedan guardadas en el dispositivo (IndexedDB), así que la próxima vez se empieza directamente por la escena; se puede editar o borrar (Ajustes).
2. **Escena**: *Agregar escena* (foto, GIF o WebP animado). Con una sola cara se procesa al instante; con varias, se tocan las que se cambian.
3. **Resultado**: *Ver escena* → mantén presionado el resultado para ver la escena original → *Descargar* / *Compartir* u *Otra escena con el mismo modelo*.

La primera vez, la ventana pide descargar los modelos (~595 MB, una sola vez; en la app de Android ya vienen incluidos). Calidad, lentes, sudor, oclusiones, GIFs y GPU están en **Ajustes** y se recuerdan.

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
| Segmentación facial: localiza lentes y piel de la escena | `bisenet_resnet_18` | 53 MB |
| 106 puntos faciales: forma de la cara (InsightFace 2d106det) | `landmark_106` | 5 MB |

- **ONNX Runtime Web** dentro de un Web Worker. Si el dispositivo tiene **WebGPU** (Chrome/Edge en Android y escritorio, Safari 26+), el modelo de intercambio (≈90 % del tiempo) corre en la **GPU**; el resto, y todo cuando no hay GPU, en WebAssembly multihilo (hasta 4 hilos gracias a COOP/COEP).
- **Validación de la GPU:** algunos chips de móvil calculan mal con WebGPU (sale una malla o la cara deformada). Cada salida de la GPU se comprueba (correlación con el recorte original, textura y color) y, la primera vez en cada dispositivo, se compara además con el mismo cálculo en la CPU; si no coincide, Mueca abandona la GPU, repite en la CPU, avisa y lo recuerda en ese dispositivo. Interruptor manual en Ajustes. Para pruebas: `?gpu=off`, `?gpu=force`, `?gpu=broken` (salida imposible), `?gpu=mesh` (malla sutil que solo detecta la comparación con la CPU).
- `inswapper_128_fp16w` es el `inswapper_128_fp16` de FaceFusion transformado en el build (`scripts/fp16-weights-fp32-compute.mjs`): **guarda los pesos en fp16** (misma descarga) pero **calcula en fp32**, así funciona en GPUs sin soporte `shader-f16`.
- Alineación, máscara de cara, igualación de tono en Lab y pegado de vuelta: puerto en JS de `backend/app/pipeline` (`src/worker/imaging.ts`).
- **Conservar los lentes de la escena** (activado por defecto): BiSeNet localiza las gafas en la escena original y, dentro de esa zona, se recupera el original solo donde es claramente más oscuro que la cara nueva (montura y cristales oscuros); los ojos siguen siendo los tuyos. En animaciones solo se aplica a las caras que llevan lentes en el primer fotograma (≈ +10 % de tiempo).
- **Conservar sudor, gotas y brillos** (activado por defecto): el modelo de intercambio genera piel nueva y borraba las gotas (o dejaba trozos de las que el detector de oclusiones tomaba por objetos). Ahora las manchas pequeñas y compactas no cuentan como oclusión, y sobre la piel y la nariz (según BiSeNet) se copia el detalle fino del original alrededor de cada brillo: gota completa con su borde, sobre tu cara. Cuesta ≈ 1,5 s más por foto y en animaciones se calcula en cada fotograma.
- **Forma de la cara** (Ajustes: *De la escena* / *Equilibrada*, por defecto / *La tuya*): el modelo de intercambio cambia los rasgos pero conserva la geometría de la cara de la escena. Con 106 puntos faciales se mide la forma de tu cara en tus fotos (las de frente) y la de la escena; el contorno (sobre todo mandíbula y mentón) y la nariz se acercan a los tuyos, y ojos, cejas y boca se recolocan conservando la expresión. La escena se deforma suavemente (mínimos cuadrados móviles, con un anillo fijo alrededor de la cara) **antes** del intercambio. Cada punto se mueve como mucho un 11 % de la distancia entre ojos y en caras de perfil el efecto se apaga, para no deformar el pelo ni el fondo. En animaciones el desplazamiento se suaviza entre fotogramas (`src/worker/reshape.ts`).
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

Mezcla los rasgos de dos personas en un niño o niña. Es un juego, no una predicción real. Hay dos formas:

**Crear desde cero** (por defecto). Funciona como los "BabyGAN", todo en el teléfono:

1. El codificador **e4e** convierte cada foto de cada persona en su "modelo" de cara dentro del generador **StyleGAN2** (latente W+, 18×512). Si hay varias fotos de una persona, se promedian.
2. Se fusionan los dos modelos con el deslizador (de 0.2 a 0.8).
3. Se añade un poco de azar en las capas finas (pelo, ojos, tono), así "Crear otro bebé" da hermanos distintos.
4. Se fija la edad (Bebé, Pequeño o Mayor) y el sexo con direcciones del espacio W. Se calcularon offline, generando 2500 caras y etiquetándolas con InsightFace (`scripts/stylegan/`).
5. El generador crea la imagen a 512 px. Hace falta descargar ~350 MB la primera vez; tarda ~3 s por bebé en un ordenador y bastante más en un teléfono.

**Usar una foto.** Hace falta una foto base de un niño o niña: la identidad mezclada de los dos se aplica con el modelo de intercambio.

- La identidad es `normalize(0.75·normalize(w·A + (1−w)·B) + 0.25·C)`, donde C es la cara de la foto base: así se conservan los rasgos infantiles.
- El deslizador limita `w` a 0.42–0.58; fuera de ese rango domina una sola persona y aparece, por ejemplo, la barba.

### App de Android

El workflow `.github/workflows/android.yml` empaqueta Mueca con **Capacitor** y la publica en la página de *Releases* del repositorio ("Mueca para Android", archivo `Mueca.apk`).

- Se compila en cada cambio de `local/`.
- Los modelos van dentro del APK (`VITE_BUNDLED=1`): no se descarga nada y funciona sin conexión.
- Guardar y Compartir usan los plugins nativos.
- El APK se firma con la clave de desarrollo `android/app/debug.keystore`, que es pública y solo sirve para uso personal. Así cada versión nueva se instala encima de la anterior.
- Para una clave propia, crea los secretos `MUECA_KEYSTORE_B64`, `MUECA_KEYSTORE_PASSWORD`, `MUECA_KEY_ALIAS` y `MUECA_KEY_PASSWORD`. Al cambiar de clave hay que desinstalar la versión anterior una vez.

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

## Licencias de los modelos

- El intercambio y los puntos faciales de InsightFace (inswapper, 2d106det), StyleGAN2 (NVIDIA, *Source Code License-NC*) y e4e son de uso **no comercial**.
- StyleGAN2 ya convertido a ONNX y el modelo de puntos faciales están en `models-src/`. El codificador e4e (int8, ONNX) se descarga en el build desde Hugging Face.
