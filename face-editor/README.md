# FaceBlend — editor de montaje facial con igualación de piel

Editor web 100 % en el navegador (sin backend) para insertar un rostro de una foto en otra,
con recorte asistido por IA local y herramientas de igualación de color y tono de piel.

**Stack:** React 19 + Vite + TypeScript + Tailwind CSS v4 · Canvas 2D · MediaPipe FaceLandmarker (WASM).

## Uso

```bash
cd face-editor
npm install      # postinstall copia el WASM de MediaPipe y descarga el modelo a public/mediapipe
npm run dev      # http://localhost:5173
npm run build    # typecheck + build de producción en dist/
```

Si no hay red durante `npm install`, el modelo se descarga en tiempo de ejecución desde
el CDN de Google. Si el detector no se puede cargar, la app sigue funcionando con el óvalo y el lazo manuales.

## Flujo

1. **Capas:** sube el *Fondo* (escena destino; define la resolución de exportación) y el *Rostro*.
2. **Recorte (M):** se detecta el contorno facial automáticamente (478 puntos de MediaPipe).
   Ajusta el margen, o usa **Óvalo** / **Lazo** (a mano alzada o punto a punto, vértices editables) y el **difuminado**.
3. **Transformación (V):** arrastra, escala con las esquinas o la rueda, rota con el tirador,
   **Espejo (H)**. *Auto-alinear* busca la cara del fondo más cercana y alinea por los ojos.
4. **Igualación de piel:** cuentagotas en la piel del fondo (I) y del rostro (O) → transferencia de
   Reinhard en CIE Lab con intensidad regulable; o *Igualar automáticamente* con las estadísticas de toda la zona.
5. **Ajustes finos:** exposición, brillo, contraste, temperatura, tinte, saturación, grano (cantidad/tamaño),
   modo de fusión (Normal, Luminosidad, Luz suave, Color, Superponer, Multiplicar) y opacidad.
6. **Borrador suave (E):** tamaño/dureza/flujo, `Alt` restaura, `[` `]` cambian el tamaño.
7. **Antes/Después:** mantén pulsado el botón o la tecla `\`. **Descargar** en PNG o JPG a resolución original.

Deshacer/rehacer: `Ctrl+Z` / `Ctrl+Shift+Z` o `Ctrl+Y`. Zoom: `Ctrl+rueda`; desplazar: `Espacio+arrastrar`.

## Arquitectura

```
src/
  App.tsx                     estado, pipeline de render, historial, atajos
  types.ts                    tipos compartidos
  components/
    CanvasEditor.tsx          composición fondo + rostro, tiradores, borrador, cuentagotas
    SourceMaskEditor.tsx      edición de la máscara sobre la foto origen
    Viewport.tsx              zoom / desplazamiento
    Toolbar.tsx, TopBar.tsx   herramientas, deshacer, antes/después, exportar
    ColorMatchPanel.tsx       igualación de piel
    AdjustmentsPanel.tsx      ajustes, grano, fusión
    MaskPanel.tsx, LayersPanel.tsx, BrushPanel.tsx, ui/*
  utils/
    colorMath.ts              sRGB ↔ lineal ↔ XYZ ↔ Lab, estadísticas, Reinhard, pipeline por píxel, grano
    imageProcessing.ts        máscara + feather (box blur ×3), capa del rostro, borrador, composición, export
    geometry.ts               transformaciones capa ↔ fondo
    faceDetection.ts          MediaPipe (carga diferida, detección en región ampliada para caras pequeñas)
    imageLoader.ts            carga local vía object URL (sin CORS / canvas "tainted")
  hooks/useHistory.ts         pila de deshacer/rehacer
```

**Pipeline:** la máscara se convierte una sola vez en una capa (`FaceLayer`: Lab precalculado + alfa difuminado).
Cada cambio de slider recalcula solo el recorte (Lab → transferencia → ajustes en lineal/sRGB → grano) y la
composición final y el borrador se hacen con operaciones de canvas aceleradas por GPU (`destination-in`,
`globalCompositeOperation` para los modos de fusión).
