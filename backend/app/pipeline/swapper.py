"""
Modelos de swap. `FaceSwapper` es la interfaz; `InSwapper` implementa
inswapper_128 (InsightFace) con "pixel boost": el recorte alineado se toma a
128·k px, se descompone en k² sub-imágenes entrelazadas de 128 px (cada una es
la cara completa desplazada medio píxel), se procesa cada una y se recompone.
Resultado: 256 o 512 px de detalle con un modelo de 128 px.
"""

from __future__ import annotations

from typing import Protocol

import cv2
import numpy as np
import onnx
from onnx import numpy_helper

from .models import ModelRegistry
from .types import DetectedFace


# plantilla ArcFace (112 px) de los 5 puntos
ARCFACE_112 = np.array(
    [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]], np.float32
)


def arcface_affine(kps: np.ndarray, size: int) -> np.ndarray:
    """Matriz de semejanza que lleva los 5 puntos a la plantilla ArcFace para un recorte de `size` px
    (misma convención que InsightFace: plantilla de 128 px = la de 112 desplazada 8 px)."""
    if size % 112 == 0:
        dst = ARCFACE_112 * (size / 112)
    else:
        r = size / 128
        dst = ARCFACE_112 * r + np.array([8 * r, 0], np.float32)
    m, _ = cv2.estimateAffinePartial2D(kps.astype(np.float32), dst, method=cv2.RANSAC, ransacReprojThreshold=100)
    return m


class FaceSwapper(Protocol):
    name: str
    model_size: int

    def prepare_source(self, embedding: np.ndarray) -> np.ndarray: ...

    def swap(self, frame: np.ndarray, target: DetectedFace, source: np.ndarray, pixel_boost: int = 1) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Devuelve (cara generada alineada, cara original alineada, matriz afín) al tamaño 128·pixel_boost."""
        ...


class InSwapper:
    model_size = 128

    def __init__(self, registry: ModelRegistry, name: str = "inswapper_128") -> None:
        self.name = name
        self.session = registry.session(name)
        # matriz que proyecta el embedding ArcFace al espacio latente del modelo
        graph = onnx.load(str(registry.path(name)))
        self.emap = numpy_helper.to_array(graph.graph.initializer[-1]).astype(np.float32)
        inputs = self.session.get_inputs()
        self.in_target = inputs[0].name
        self.in_source = inputs[1].name
        self.dtype = np.float16 if "float16" in inputs[0].type else np.float32

    def prepare_source(self, embedding: np.ndarray) -> np.ndarray:
        latent = embedding.reshape(1, -1).astype(np.float32) @ self.emap
        latent /= np.linalg.norm(latent)
        return latent.astype(self.dtype)

    def _run(self, aligned_rgb01: np.ndarray, latent: np.ndarray) -> np.ndarray:
        blob = aligned_rgb01.transpose(2, 0, 1)[None].astype(self.dtype)
        pred = self.session.run(None, {self.in_target: blob, self.in_source: latent})[0][0]
        return pred.transpose(1, 2, 0).astype(np.float32)

    def swap(self, frame: np.ndarray, target: DetectedFace, source: np.ndarray, pixel_boost: int = 1) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        k = max(1, int(pixel_boost))
        size = self.model_size * k
        affine = arcface_affine(target.kps, size)
        crop = cv2.warpAffine(frame, affine, (size, size), flags=cv2.INTER_CUBIC if k > 1 else cv2.INTER_LINEAR, borderValue=0.0)
        rgb = crop[:, :, ::-1].astype(np.float32) / 255.0
        m = self.model_size
        # implosión: (k·m, k·m) -> k² imágenes (m, m) entrelazadas
        tiles = rgb.reshape(m, k, m, k, 3).transpose(1, 3, 0, 2, 4).reshape(k * k, m, m, 3)
        out = np.stack([self._run(t, source) for t in tiles])
        # explosión inversa
        fake = out.reshape(k, k, m, m, 3).transpose(2, 0, 3, 1, 4).reshape(size, size, 3)
        fake_bgr = (fake[:, :, ::-1].clip(0, 1) * 255).round().astype(np.uint8)
        return fake_bgr, crop, affine
