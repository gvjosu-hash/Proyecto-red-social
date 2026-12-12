// Copia el runtime WASM de ONNX Runtime Web a public/ort (servido desde el mismo dominio).
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
const src = "node_modules/onnxruntime-web/dist/";
const dst = "public/ort/";
if (!existsSync(src)) process.exit(0);
mkdirSync(dst, { recursive: true });
for (const f of [
  "ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs",                  // CPU
  "ort-wasm-simd-threaded.asyncify.wasm", "ort-wasm-simd-threaded.asyncify.mjs", // CPU + WebGPU
]) copyFileSync(src + f, dst + f);
console.log("ONNX Runtime Web copiado a public/ort");
