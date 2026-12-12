"""Tipos compartidos del pipeline."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np


@dataclass
class DetectedFace:
    """Una cara detectada en una imagen (coordenadas en píxeles de esa imagen)."""

    bbox: np.ndarray  # (4,) x1, y1, x2, y2
    kps: np.ndarray  # (5, 2) ojos, nariz, comisuras
    score: float
    embedding: np.ndarray | None = None  # (512,) ArcFace normalizado
    age: int | None = None
    gender: str | None = None  # "M" | "F"

    @property
    def area(self) -> float:
        x1, y1, x2, y2 = self.bbox
        return float(max(0.0, x2 - x1) * max(0.0, y2 - y1))

    def to_dict(self) -> dict[str, Any]:
        return {
            "bbox": [float(v) for v in self.bbox],
            "kps": [[float(x), float(y)] for x, y in self.kps],
            "score": float(self.score),
            "age": self.age,
            "gender": self.gender,
        }

    @classmethod
    def from_dict(cls, d: dict[str, Any], embedding: np.ndarray | None = None) -> "DetectedFace":
        return cls(
            bbox=np.asarray(d["bbox"], dtype=np.float32),
            kps=np.asarray(d["kps"], dtype=np.float32),
            score=float(d.get("score", 1.0)),
            embedding=embedding,
            age=d.get("age"),
            gender=d.get("gender"),
        )


ProgressFn = Any  # Callable[[float, str], None]; Any para no forzar typing.Protocol aquí


@dataclass
class FrameStats:
    faces_swapped: int = 0
    timings_ms: dict[str, float] = field(default_factory=dict)
