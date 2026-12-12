# Generador de caras (modo «Nuestro bebé»)

Mueca crea al niño o niña desde cero con **StyleGAN2 (FFHQ, config-f)**. Los
archivos ya convertidos están en `local/models-src/` y `public/models/baby_latent.bin`;
estos scripts solo sirven para regenerarlos (necesitan PyTorch, no se usan en el build).

1. Pesos: `stylegan2-ffhq-config-f.pt` (formato rosinality, p. ej. en Hugging Face
   `akhaliq/jojogan-stylegan2-ffhq-config-f`). Se cargan con `weights_only=True`.
2. `sg2.py`: el generador sin operaciones a medida, exportable a ONNX. Genera a
   512 px y aplica el último bloque (el de 1024) sin ampliar: así se conservan el
   color y el contraste sin la memoria de 1024 px (≈270 MB en una sola capa).
3. `export.py` → `sg2_mapping.onnx` y `sg2_synthesis.onnx`; `tofp16w.py` guarda
   los pesos en fp16 (la mitad de descarga) con el cálculo en fp32.
4. `label.py` + `fit.py`: generan miles de caras al azar, las etiquetan con
   InsightFace (edad y sexo) y calculan las direcciones de edad (niño − adulto) y
   sexo (hombre − mujer) en W. Escriben `baby_latent.bin`.
5. El codificador **e4e** (que convierte las fotos de los padres en latentes W+ de
   este mismo generador) no se convierte aquí: se descarga en el build, ya en ONNX
   int8, desde Hugging Face (`jqhisme/e4e-ffhq-onnx`).

Licencia: los pesos de StyleGAN2 son de NVIDIA bajo la *Nvidia Source Code
License-NC*, y e4e también es de uso no comercial: solo uso personal, igual que el
modelo de intercambio de InsightFace.
