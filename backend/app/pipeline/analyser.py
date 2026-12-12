"""Detección de caras, landmarks y embeddings (InsightFace buffalo_l)."""

from __future__ import annotations

import threading

import numpy as np
from insightface.app import FaceAnalysis

from .models import ModelRegistry
from .types import DetectedFace


class FaceAnalyser:
    def __init__(self, registry: ModelRegistry, det_size: int = 640, det_thresh: float = 0.5) -> None:
        self.registry = registry
        self.det_size = det_size
        self.det_thresh = det_thresh
        self._app: FaceAnalysis | None = None
        self._lock = threading.Lock()

    def _load(self) -> FaceAnalysis:
        if self._app is None:
            with self._lock:
                if self._app is None:
                    self.registry.ensure("buffalo_l")
                    app = FaceAnalysis(
                        name="buffalo_l",
                        root=str(self.registry.models_dir),
                        allowed_modules=["detection", "recognition", "genderage"],
                        providers=self.registry.providers,
                    )
                    app.prepare(
                        ctx_id=0 if self.registry.device == "cuda" else -1,
                        det_size=(self.det_size, self.det_size),
                        det_thresh=self.det_thresh,
                    )
                    self._app = app
        return self._app

    def detect(self, img_bgr: np.ndarray, max_faces: int = 0) -> list[DetectedFace]:
        """Caras ordenadas de izquierda a derecha (orden estable para el mapeo)."""
        faces = self._load().get(img_bgr, max_num=max_faces)
        out = [
            DetectedFace(
                bbox=f.bbox.astype(np.float32),
                kps=f.kps.astype(np.float32),
                score=float(f.det_score),
                embedding=f.normed_embedding.astype(np.float32) if f.get("embedding") is not None else None,
                age=int(f.age) if f.get("age") is not None else None,
                gender=("M" if int(f.gender) == 1 else "F") if f.get("gender") is not None else None,
            )
            for f in faces
        ]
        out.sort(key=lambda f: float(f.bbox[0]))
        return out

    def largest(self, img_bgr: np.ndarray) -> DetectedFace | None:
        faces = self.detect(img_bgr)
        return max(faces, key=lambda f: f.area) if faces else None


def mean_identity(embeddings: list[np.ndarray]) -> np.ndarray:
    """
    Identidad a partir de varias fotos de la misma persona: media de los
    embeddings normalizados, renormalizada. Con distintas poses y luces la
    identidad es más estable que con una sola foto.
    """
    if not embeddings:
        raise ValueError("Sin embeddings")
    m = np.mean(np.stack(embeddings), axis=0)
    return (m / (np.linalg.norm(m) + 1e-8)).astype(np.float32)
