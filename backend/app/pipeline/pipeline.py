"""
Orquestación del face swap.

    detección (FaceAnalyser) → alineación ArcFace → swap (InSwapper, con pixel
    boost) → igualación de color → blending (máscara difuminada) →
    restauración (GFPGAN/CodeFormer)

El pipeline no sabe nada de HTTP, colas ni almacenamiento: recibe arrays y
devuelve arrays, así se puede usar igual desde el worker, un script o (en el
futuro) un bucle de webcam.
"""

from __future__ import annotations

import logging
import shutil
import subprocess
import tempfile
import time
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Callable

import cv2
import numpy as np

from .analyser import FaceAnalyser
from .blending import box_mask, face_mask, match_color, paste_back
from .enhancer import FaceEnhancer
from .models import MODELS, ModelRegistry
from .parser import FaceParser
from .swapper import FaceSwapper, InSwapper
from .types import DetectedFace

log = logging.getLogger(__name__)

Progress = Callable[[float, str], None]


def _noop(_: float, __: str) -> None:
    pass


@dataclass(frozen=True)
class QualityPreset:
    name: str
    swapper: str = "inswapper_128"
    pixel_boost: int = 1  # 1 → 128 px, 2 → 256 px, 4 → 512 px
    enhancer: str | None = None
    enhancer_blend: float = 0.8
    codeformer_fidelity: float = 0.7
    color_match: float = 0.0  # 0..1 igualar el tono con la cara original
    mask_blur: float = 0.3
    # "ellipse" (evita el pelo inventado en las esquinas de la frente) o "box" (máscara clásica)
    mask_shape: str = "ellipse"
    # recorta la máscara por arriba (frente) para conservar flequillo/pelo del target
    mask_padding_top: float = 0.0
    # segmentación facial: no pegar el pelo que el modelo inventa
    region_mask: bool = True


PRESETS: dict[str, QualityPreset] = {
    "fast": QualityPreset("fast", pixel_boost=1, enhancer=None, color_match=0.0),
    "balanced": QualityPreset("balanced", pixel_boost=2, enhancer="gfpgan_1.4", enhancer_blend=0.6, color_match=0.5),
    "ultra": QualityPreset("ultra", pixel_boost=4, enhancer="gfpgan_1.4", enhancer_blend=0.85, color_match=0.5),
}


@dataclass
class SwapAssignment:
    """Qué identidad (embedding) poner sobre qué cara del target."""

    target: DetectedFace
    source_embedding: np.ndarray


class FaceSwapPipeline:
    def __init__(self, registry: ModelRegistry, det_size: int = 640, det_thresh: float = 0.5) -> None:
        self.registry = registry
        self.analyser = FaceAnalyser(registry, det_size=det_size, det_thresh=det_thresh)
        self._swappers: dict[str, FaceSwapper] = {}
        self._enhancers: dict[str, FaceEnhancer] = {}
        self._parser: FaceParser | None = None

    # ------------------------------------------------------------------ modelos
    def swapper(self, name: str) -> FaceSwapper:
        if name not in self._swappers:
            if not name.startswith("inswapper"):
                raise ValueError(f"Swapper no soportado todavía: {name}")
            self._swappers[name] = InSwapper(self.registry, name)
        return self._swappers[name]

    def enhancer(self, name: str) -> FaceEnhancer:
        if name not in self._enhancers:
            if MODELS.get(name, None) is None or MODELS[name].kind != "enhancer":
                raise ValueError(f"Enhancer desconocido: {name}")
            self._enhancers[name] = FaceEnhancer(self.registry, name)
        return self._enhancers[name]

    def parser(self) -> FaceParser:
        if self._parser is None:
            self._parser = FaceParser(self.registry)
        return self._parser

    def warmup(self, preset: QualityPreset = PRESETS["balanced"]) -> None:
        """Carga los modelos de antemano (evita la latencia del primer trabajo)."""
        self.analyser.detect(np.zeros((64, 64, 3), np.uint8))
        self.swapper(preset.swapper)
        if preset.enhancer:
            self.enhancer(preset.enhancer)
        if preset.region_mask:
            self.parser()

    # ------------------------------------------------------------------ imagen
    def swap_faces(self, frame: np.ndarray, assignments: list[SwapAssignment], preset: QualityPreset, progress: Progress = _noop) -> np.ndarray:
        """Aplica todas las asignaciones sobre un fotograma (BGR uint8)."""
        if not assignments:
            return frame.copy()
        swapper = self.swapper(preset.swapper)
        enhancer = self.enhancer(preset.enhancer) if preset.enhancer else None
        size = swapper.model_size * preset.pixel_boost
        if preset.mask_shape == "box":
            mask = box_mask(size, blur=preset.mask_blur, padding=(preset.mask_padding_top, 0.0, 0.0, 0.0))
        else:
            mask = face_mask(size, blur=preset.mask_blur, padding_top=preset.mask_padding_top)
        out = frame.copy()
        n = len(assignments)
        for i, a in enumerate(assignments):
            progress(i / n, f"Intercambiando cara {i + 1}/{n}")
            latent = swapper.prepare_source(a.source_embedding)
            fake, original, affine = swapper.swap(out, a.target, latent, preset.pixel_boost)
            face_mask_i = mask
            if preset.region_mask:
                face_mask_i = mask * self.parser().region_mask(fake, preset.mask_blur)
            if preset.color_match > 0:
                fake = match_color(fake, original, face_mask_i, preset.color_match)
            out = paste_back(out, fake, affine, face_mask_i)
            if enhancer is not None:
                progress((i + 0.6) / n, f"Restaurando cara {i + 1}/{n}")
                out = enhancer.enhance(out, a.target, blend=preset.enhancer_blend, fidelity=preset.codeformer_fidelity)
        progress(1.0, "Listo")
        return out

    # ------------------------------------------------------------------ vídeo
    def swap_video(
        self,
        src: Path,
        dst: Path,
        references: list[tuple[np.ndarray, np.ndarray]],
        preset: QualityPreset,
        max_seconds: float,
        progress: Progress = _noop,
        similarity: float = 0.35,
    ) -> Path:
        """
        Vídeo corto, fotograma a fotograma. `references` = [(embedding de la cara
        del target, embedding de la identidad fuente)]; en cada fotograma cada
        cara detectada se asocia a la referencia más parecida (coseno) y, si
        supera `similarity`, se le aplica su identidad. El audio se conserva si
        hay ffmpeg disponible.
        """
        cap = cv2.VideoCapture(str(src))
        if not cap.isOpened():
            raise ValueError("No se pudo abrir el vídeo")
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total = int(min(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0, fps * max_seconds)) or int(fps * max_seconds)
        refs = np.stack([r[0] for r in references]) if references else np.zeros((0, 512), np.float32)
        tmpdir = Path(tempfile.mkdtemp(prefix="fsv_"))
        raw = tmpdir / "raw.mp4"
        writer = cv2.VideoWriter(str(raw), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))
        frame_preset = replace(preset)
        t0 = time.time()
        try:
            for idx in range(total):
                ok, frame = cap.read()
                if not ok:
                    break
                assigns: list[SwapAssignment] = []
                if len(refs):
                    for face in self.analyser.detect(frame):
                        if face.embedding is None:
                            continue
                        sims = refs @ face.embedding
                        j = int(np.argmax(sims))
                        if sims[j] >= similarity:
                            assigns.append(SwapAssignment(face, references[j][1]))
                writer.write(self.swap_faces(frame, assigns, frame_preset) if assigns else frame)
                if idx % 5 == 0:
                    eta = (time.time() - t0) / (idx + 1) * (total - idx - 1)
                    progress((idx + 1) / total * 0.95, f"Fotograma {idx + 1}/{total} · ~{int(eta)} s")
        finally:
            cap.release()
            writer.release()
        progress(0.97, "Codificando vídeo")
        dst.parent.mkdir(parents=True, exist_ok=True)
        if shutil.which("ffmpeg"):
            cmd = [
                "ffmpeg", "-y", "-loglevel", "error", "-i", str(raw), "-i", str(src), "-t", f"{max_seconds}",
                "-map", "0:v:0", "-map", "1:a:0?", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18",
                "-c:a", "aac", "-shortest", str(dst),
            ]
            subprocess.run(cmd, check=True)
        else:
            shutil.move(str(raw), dst)
        shutil.rmtree(tmpdir, ignore_errors=True)
        progress(1.0, "Listo")
        return dst
