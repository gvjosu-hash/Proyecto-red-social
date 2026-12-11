# FaceBlend — editor de montaje facial con igualación de piel

Editor web 100 % en el navegador (sin backend) para insertar un rostro de una foto en otra,
con recorte asistido por IA local y herramientas de igualación de color y tono de piel.

**Stack:** React 19 + Vite + TypeScript + Tailwind CSS v4 · Canvas 2D · MediaPipe FaceLandmarker + ImageSegmenter (WASM).

## Uso

```bash
npm install      # postinstall copia el WASM de MediaPipe y descarga los modelos (~20 MB) a public/mediapipe
npm run dev      # http://localhost:5173
npm run build    # typecheck + build de producción en dist/
```

Si no hay red durante `npm install`, el modelo se descarga en tiempo de ejecución desde
el CDN de Google. Si el detector no se puede cargar, la app sigue funcionando con el óvalo y el lazo manuales.

## Flujo

### Modo modelo 3D (por defecto)

1. **Primero tus fotos:** sube varias fotos tuyas (de frente, ¾ izquierda y derecha, distintas luces).
   FaceBlend las **escanea** (478 puntos 3D por foto, con profundidad), las frontaliza y construye un
   **modelo de tu cara**: una malla 3D media con una textura desplegada (UV cilíndrica) que mezcla cada zona
   desde la foto donde mejor se ve, quitando la luz de cada foto e igualando el color entre ellas.
   La tarjeta *Modelo 3D de tu cara* muestra la textura y el % de la cara cubierto.
2. **Después la escena:** se detecta la cara de la escena y el modelo se **reproyecta sobre su malla**
   (pose, giro, expresión y forma de esa cara), con la frente fundida hacia la de la escena,
   luz de la escena, fusión Poisson del borde y nitidez igualada.
   **El modelo se guarda sin color** (solo luminosidad: detalle, rasgos y barba), para que el fondo o el pelo que
   se cuelan en los bordes de tus fotos no tiñan la piel. Al montar, el color se toma de la **piel de la cara de la
   escena** zona por zona (ignorando ojos, cejas, boca y barba); los labios conservan su diferencia de color con la
   piel y los ojos y el vello oscuro su propio color. Después se aplican las luces y sombras de la escena.
   *Conservar tu forma* (65 % por defecto): tu forma 3D se coloca en la pose de la escena y se mezcla con la
   cara de la escena; el contorno siempre sigue a la escena y la boca conserva más su expresión, así tus ojos,
   nariz y boca no se deforman. La *luz de la escena* copia el tono **absoluto y local** de la piel de la escena
   (luminosidad y color por zonas: un lado más cálido, una sombra, un rubor), no solo un promedio.
3. Con el interruptor *Usar el modelo 3D* se vuelve al modo clásico de foto (abajo).

Limitaciones: no es un modelo generativo entrenado (eso requeriría un servidor con GPU); las zonas que
ninguna foto ve se rellenan con tu tono de piel, así que conviene aportar varios ángulos. Las gafas de la
escena pueden quedar parcialmente tapadas.

### Modo foto

1. **Escena + tus fotos:** elige la foto destino y **una o varias fotos tuyas** (distintos ángulos y luces).
2. **Automático:** cada foto se analiza (contorno facial, giro/inclinación de la cabeza y dirección de la luz).
   FaceBlend busca la cara de la escena (también en fotos de grupo), **elige la foto que mejor encaja**
   (mostrando un % de coincidencia y volteándola si encaja mejor), la **alinea por los ojos**, **adapta tu rostro a la forma
   de la cara de la escena** (contorno, mandíbula, mejillas y, con menos intensidad, la posición de los rasgos) e **iguala el tono de piel**.
3. **Ajuste fino** con pestañas:
   - **Fotos:** cambiar de foto (mantiene la alineación), "Elegir la foto que mejor encaja", tamaño, giro, espejo.
     *Adaptar a la forma de la escena*: activar/desactivar, intensidad del contorno y de los rasgos, ver el contorno de la escena.
   - **Recorte:** detección automática, margen, óvalo o lazo y difuminado del borde (automático: ~7 % del ancho de la cara).
     *Precisión (pelo y fondo)*: segmentación por IA (MediaPipe selfie multiclase) que quita tu pelo de la frente
     y las sienes (conservando barba y bigote), elimina el fondo que se cuela por los bordes y mantiene el pelo / flequillo
     de la escena por delante de tu cara.
   - **Piel:** igualación automática (Reinhard en CIE Lab) o con dos muestras de cuentagotas; intensidad.
   - **Ajustes:** *Integración con la escena*:
     **Luz de la escena** (tu cara toma las luces y sombras de la persona original sin perder tus rasgos ni tu barba),
     **Fundir bordes** (clonación de Poisson: el borde coincide con la piel de la escena —ignorando su pelo y fondo— y la corrección se interpola como membrana armónica hacia el centro) e
     **Igualar nitidez** (automática: mide la textura de la piel de la escena y suaviza tu rostro lo justo).
     Además: exposición, brillo, contraste, temperatura, tinte, saturación, grano, modo de fusión y opacidad.
   - **Borrador:** borrar/restaurar bordes con tamaño, dureza y flujo.
4. **Comparar** (mantener pulsado) y **Guardar** en JPG/PNG a resolución original, o **Compartir** (Android).

### En el móvil (Android)

- Panel de pestañas en la parte inferior, plegable para ver la foto a pantalla completa.
- Un dedo mueve el rostro; **dos dedos lo escalan y giran a la vez**. En las demás herramientas, dos dedos hacen zoom y desplazan la vista.
- Es una **PWA instalable**: en Chrome, menú ⋮ → *Instalar aplicación* / *Añadir a pantalla de inicio*. Funciona sin conexión.
- Las fotos grandes de móvil se procesan a una resolución de trabajo limitada para que los sliders vayan fluidos; la exportación mantiene la resolución de la escena.

### Escritorio

Atajos: `V` mover · `M` recorte · `E` borrador · `I`/`O` muestras de piel · `H` espejo · `\` comparar ·
`Ctrl+Z`/`Ctrl+Y` deshacer/rehacer · `Ctrl+rueda` zoom · `Espacio+arrastrar` desplazar · flechas, `+`/`−`, `,`/`.` ajuste fino.

## Arquitectura

```
src/
  App.tsx                     estado, pipeline de render, historial, atajos
  types.ts                    tipos compartidos
  components/
    CanvasEditor.tsx          composición fondo + rostro, tiradores, borrador, cuentagotas
    SourceMaskEditor.tsx      edición de la máscara sobre la foto origen
    Viewport.tsx              zoom / desplazamiento
    Toolbar.tsx, TopBar.tsx   herramientas, deshacer, comparar, guardar/compartir
    PanelTabs.tsx             pestañas (arriba en escritorio, barra inferior en móvil)
    PhotosPanel.tsx           escena, galería de tus fotos, posición
    ColorMatchPanel.tsx       igualación de piel
    AdjustmentsPanel.tsx      ajustes, grano, fusión
    MaskPanel.tsx, BrushPanel.tsx, ui/*
  utils/
    colorMath.ts              sRGB ↔ lineal ↔ XYZ ↔ Lab, estadísticas, Reinhard, pipeline por píxel, grano
    imageProcessing.ts        máscara + feather (box blur ×3), capa del rostro, borrador, composición, export
    geometry.ts               transformaciones capa ↔ fondo
    faceDetection.ts          MediaPipe (carga diferida, búsqueda por mosaico para caras pequeñas),
                              análisis de pose/luz y puntuación de coincidencia entre fotos
    imageLoader.ts            carga local vía object URL (sin CORS / canvas "tainted")
    warp.ts                   adaptación de forma: ~150 puntos faciales, Delaunay y warp afín por triángulo
    segmentation.ts           pelo/fondo: máscara de recorte refinada y capa del flequillo de la escena
    blend.ts                  integración: luz de la escena, fusión de bordes (≈ Poisson) y estimación de nitidez
  hooks/useHistory.ts         pila de deshacer/rehacer
  hooks/useMediaQuery.ts      diseño móvil / escritorio
public/manifest.webmanifest, sw.js, icons/   PWA instalable y sin conexión
```

**Pipeline:** la máscara se convierte una sola vez en una capa (`FaceLayer`: Lab precalculado + alfa difuminado).
Cada cambio de slider recalcula solo el recorte (Lab → transferencia → ajustes en lineal/sRGB → grano) y la
composición final y el borrador se hacen con operaciones de canvas aceleradas por GPU (`destination-in`,
`globalCompositeOperation` para los modos de fusión).
