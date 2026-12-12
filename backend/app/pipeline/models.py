"""
Registro de modelos ONNX: dónde se descargan, qué licencia tienen y cómo se
cargan (CUDA si está disponible, si no CPU). Las sesiones se crean una sola
vez por proceso y se reutilizan.

Añadir un modelo nuevo (p. ej. HyperSwap o SimSwap) = añadir su `ModelSpec`
aquí y una clase que implemente `FaceSwapper` / `FaceEnhancer`.
"""

from __future__ import annotations

import logging
import shutil
import threading
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import onnxruntime as ort

log = logging.getLogger(__name__)

FF = "https://github.com/facefusion/facefusion-assets/releases/download/models-3.0.0"

ModelKind = Literal["analyser", "swapper", "enhancer", "parser"]


@dataclass(frozen=True)
class ModelSpec:
    name: str
    kind: ModelKind
    filename: str  # relativo a models_dir (para un zip: la carpeta resultante)
    url: str
    size_mb: int
    license: str
    description: str
    is_zip: bool = False


MODELS: dict[str, ModelSpec] = {
    m.name: m
    for m in [
        ModelSpec(
            "buffalo_l", "analyser", "models/buffalo_l",
            "https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip",
            280, "InsightFace — solo uso no comercial / investigación",
            "Detección (SCRFD 10G), landmarks y embeddings ArcFace (R50).", is_zip=True,
        ),
        ModelSpec(
            "inswapper_128", "swapper", "inswapper_128.onnx", f"{FF}/inswapper_128.onnx",
            530, "InsightFace — solo uso no comercial / investigación",
            "Swap de identidad 128 px (con 'pixel boost' hasta 512 px).",
        ),
        ModelSpec(
            "inswapper_128_fp16", "swapper", "inswapper_128_fp16.onnx", f"{FF}/inswapper_128_fp16.onnx",
            265, "InsightFace — solo uso no comercial / investigación",
            "Igual que inswapper_128 en media precisión (más rápido en GPU).",
        ),
        ModelSpec(
            "bisenet_resnet_34", "parser", "bisenet_resnet_34.onnx", f"{FF}/bisenet_resnet_34.onnx",
            90, "MIT (face-parsing.PyTorch)",
            "Segmentación facial (piel, ojos, boca, pelo…): máscara precisa sin pelo.",
        ),
        ModelSpec(
            "gfpgan_1.4", "enhancer", "gfpgan_1.4.onnx", f"{FF}/gfpgan_1.4.onnx",
            325, "Apache-2.0 (GFPGAN, Tencent ARC)",
            "Restauración facial 512 px.",
        ),
        ModelSpec(
            "codeformer", "enhancer", "codeformer.onnx", f"{FF}/codeformer.onnx",
            360, "S-Lab License 1.0 — solo uso no comercial",
            "Restauración facial 512 px con control de fidelidad.",
        ),
    ]
}


def available_providers(preference: str = "auto") -> list[str]:
    """Proveedores de ejecución de ONNX Runtime según la preferencia."""
    avail = ort.get_available_providers()
    if preference in ("auto", "cuda") and "CUDAExecutionProvider" in avail:
        return ["CUDAExecutionProvider", "CPUExecutionProvider"]
    if preference == "cuda":
        log.warning("CUDA pedido pero no disponible en onnxruntime: se usa CPU")
    return ["CPUExecutionProvider"]


class ModelRegistry:
    """Descarga perezosa + caché de sesiones ONNX (seguro entre hilos)."""

    def __init__(self, models_dir: Path, providers: list[str], auto_download: bool = True) -> None:
        self.models_dir = Path(models_dir)
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.providers = providers
        self.auto_download = auto_download
        self._sessions: dict[str, ort.InferenceSession] = {}
        self._lock = threading.Lock()

    @property
    def device(self) -> str:
        return "cuda" if "CUDAExecutionProvider" in self.providers else "cpu"

    def path(self, name: str) -> Path:
        return self.models_dir / MODELS[name].filename

    def is_available(self, name: str) -> bool:
        p = self.path(name)
        return p.is_dir() and any(p.glob("*.onnx")) if MODELS[name].is_zip else p.is_file()

    def ensure(self, name: str) -> Path:
        """Devuelve la ruta del modelo, descargándolo si hace falta."""
        if name not in MODELS:
            raise KeyError(f"Modelo desconocido: {name}")
        spec = MODELS[name]
        if self.is_available(name):
            return self.path(name)
        if not self.auto_download:
            raise FileNotFoundError(
                f"Falta el modelo '{name}' en {self.path(name)}. Ejecuta `python scripts/download_models.py {name}`."
            )
        with self._lock:
            if not self.is_available(name):
                download(spec, self.models_dir)
        return self.path(name)

    def session(self, name: str) -> ort.InferenceSession:
        if name in self._sessions:
            return self._sessions[name]
        path = self.ensure(name)
        with self._lock:
            if name not in self._sessions:
                opts = ort.SessionOptions()
                opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                log.info("Cargando %s (%s)", name, self.providers[0])
                self._sessions[name] = ort.InferenceSession(str(path), sess_options=opts, providers=self.providers)
        return self._sessions[name]


def download(spec: ModelSpec, models_dir: Path) -> None:
    """Descarga con fichero temporal (.part) para no dejar modelos a medias."""
    target = models_dir / (Path(spec.filename).name + (".zip" if spec.is_zip else ""))
    tmp = target.with_suffix(target.suffix + ".part")
    target.parent.mkdir(parents=True, exist_ok=True)
    log.info("Descargando %s (~%d MB) desde %s", spec.name, spec.size_mb, spec.url)
    req = urllib.request.Request(spec.url, headers={"User-Agent": "faceswap-studio"})
    with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f, length=1 << 20)
    if spec.is_zip:
        dest = models_dir / spec.filename
        dest.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(tmp) as z:
            for member in z.infolist():
                if member.is_dir() or not member.filename.endswith(".onnx"):
                    continue
                # aplanar (algunos zips traen una carpeta interna)
                with z.open(member) as src, open(dest / Path(member.filename).name, "wb") as out:
                    shutil.copyfileobj(src, out)
        tmp.unlink()
    else:
        tmp.replace(models_dir / spec.filename)
    log.info("Modelo %s listo", spec.name)
