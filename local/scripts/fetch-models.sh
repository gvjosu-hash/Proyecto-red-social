#!/usr/bin/env bash
# Descarga los modelos ONNX y los deja en public/models/ partidos en trozos
# de 40 MB (límite cómodo para hosting estático) + un manifiesto models.json.
# Se ejecuta en el build de Vercel; los modelos NO se suben al repositorio.
# GitHub no envía cabeceras CORS, por eso se sirven desde el mismo dominio.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="https://github.com/facefusion/facefusion-assets/releases/download/models-3.0.0"
OUT=public/models
CACHE="${MODELS_CACHE:-.models-cache}"   # copia local para no descargar en cada build
mkdir -p "$OUT" "$CACHE"
MODELS=(scrfd_2.5g arcface_w600k_r50 inswapper_128_fp16)

for m in "${MODELS[@]}"; do
  if [ ! -s "$CACHE/$m.onnx" ]; then
    echo "Descargando $m.onnx…"
    curl -fL --retry 4 --retry-delay 3 -o "$CACHE/$m.onnx.part" "$BASE/$m.onnx"
    mv "$CACHE/$m.onnx.part" "$CACHE/$m.onnx"
  fi
done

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
json+=",\"inswapper_emap\":{\"file\":\"inswapper_emap.bin\",\"size\":$emap_size,\"parts\":[\"inswapper_emap.bin\"]}}"
echo "$json" > "$OUT/models.json"
echo "Listo: $(ls "$OUT" | wc -l) archivos en $OUT"
