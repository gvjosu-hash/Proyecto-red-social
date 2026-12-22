#!/usr/bin/env bash
# Descarga los modelos ONNX y los deja en public/models/ partidos en trozos
# de 40 MB (límite cómodo para hosting estático) + un manifiesto models.json.
# Se ejecuta en el build de Vercel; los modelos NO se suben al repositorio.
# GitHub no envía cabeceras CORS, por eso se sirven desde el mismo dominio.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="https://github.com/facefusion/facefusion-assets/releases/download"
OUT=public/models
CACHE="${MODELS_CACHE:-.models-cache}"   # copia local para no descargar en cada build
mkdir -p "$OUT" "$CACHE"
# versión/nombre de cada modelo en facefusion-assets
SOURCES=(models-3.0.0/retinaface_10g models-3.0.0/arcface_w600k_r50 models-3.0.0/inswapper_128_fp16 models-3.1.0/xseg_1 models-3.1.0/bisenet_resnet_18)
# Lo que se publica: el intercambio va con pesos fp16 pero cálculo fp32 (ver fp16-weights-fp32-compute.mjs)
MODELS=(retinaface_10g arcface_w600k_r50 inswapper_128_fp16w xseg_1 bisenet_resnet_18)

for s in "${SOURCES[@]}"; do
  m="${s#*/}"
  if [ ! -s "$CACHE/$m.onnx" ]; then
    echo "Descargando $m.onnx…"
    curl -fL --retry 4 --retry-delay 3 -o "$CACHE/$m.onnx.part" "$BASE/$s.onnx"
    mv "$CACHE/$m.onnx.part" "$CACHE/$m.onnx"
  fi
done

if [ ! -s "$CACHE/inswapper_128_fp16w.onnx" ]; then
  echo "Convirtiendo inswapper_128_fp16 (pesos fp16, cálculo fp32)…"
  node scripts/fp16-weights-fp32-compute.mjs "$CACHE/inswapper_128_fp16.onnx" "$CACHE/inswapper_128_fp16w.onnx"
fi

# Generador de caras StyleGAN2 (modo bebé): ya convertido a ONNX (fp16) y guardado en el repositorio
# en trozos, porque convertirlo necesita PyTorch (ver scripts/stylegan/).
cat models-src/sg2_synthesis_fp16w.onnx.part-* > "$CACHE/sg2_synthesis_fp16w.onnx"
cp models-src/sg2_mapping_fp16w.onnx "$CACHE/sg2_mapping_fp16w.onnx"
MODELS+=(sg2_mapping_fp16w sg2_synthesis_fp16w)

# 106 puntos faciales (InsightFace 2d106det, 5 MB): forma de la cara para adaptarla a la del usuario
cp models-src/landmark_106.onnx "$CACHE/landmark_106.onnx"
MODELS+=(landmark_106)

# Codificador e4e (int8): convierte la foto de cada padre en su "modelo" (latente W+) del generador.
# El grafo y sus pesos vienen en dos archivos; el motor los une al cargarlo (externalData).
E4E="https://huggingface.co/jqhisme/e4e-ffhq-onnx/resolve/main"
for f in e4e_encoder_int8.onnx e4e_encoder_int8.onnx.data; do
  if [ ! -s "$CACHE/$f" ]; then
    echo "Descargando $f…"
    curl -fL --retry 4 --retry-delay 3 -o "$CACHE/$f.part" "$E4E/$f"
    mv "$CACHE/$f.part" "$CACHE/$f"
  fi
done
ln -f "$CACHE/e4e_encoder_int8.onnx.data" "$CACHE/e4e_encoder_int8_data.onnx" 2>/dev/null || cp "$CACHE/e4e_encoder_int8.onnx.data" "$CACHE/e4e_encoder_int8_data.onnx"
MODELS+=(e4e_encoder_int8 e4e_encoder_int8_data)

rm -f "$OUT"/*.onnx.part-* "$OUT/models.json"
json="{"
sep=""
for m in "${MODELS[@]}"; do
  split -b 40m -d -a 2 "$CACHE/$m.onnx" "$OUT/$m.onnx.part-"
  size=$(wc -c < "$CACHE/$m.onnx" | tr -d ' ')
  parts=$(cd "$OUT" && ls "$m.onnx.part-"* | sed 's/.*/"&"/' | paste -sd, -)
  json+="$sep\"$m\":{\"file\":\"$m.onnx\",\"size\":$size,\"parts\":[$parts]}"
  sep=","
done
emap_size=$(wc -c < "$OUT/inswapper_emap.bin" | tr -d ' ')
baby_size=$(wc -c < "$OUT/baby_latent.bin" | tr -d ' ')
json+=",\"inswapper_emap\":{\"file\":\"inswapper_emap.bin\",\"size\":$emap_size,\"parts\":[\"inswapper_emap.bin\"]}"
json+=",\"baby_latent\":{\"file\":\"baby_latent.bin\",\"size\":$baby_size,\"parts\":[\"baby_latent.bin\"]}}"
echo "$json" > "$OUT/models.json"
echo "Listo: $(ls "$OUT" | wc -l) archivos en $OUT"
