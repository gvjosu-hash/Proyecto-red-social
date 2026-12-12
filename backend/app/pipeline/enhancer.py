"""Restauración facial (GFPGAN 1.4 / CodeFormer) sobre la cara ya intercambiada."""

from __future__ import annotations

import cv2
import numpy as np

from .blending import box_mask, paste_back
from .models import ModelRegistry
from .types import DetectedFace

# plantilla FFHQ (5 puntos) normalizada, la de entrenamiento de GFPGAN/CodeFormer
FFHQ_TEMPLATE = np.array(
    [[0.37691676, 0.46864664], [0.62285697, 0.46912813], [0.50123859, 0.61331904], [0.39308822, 0.72541100], [0.61150205, 0.72490465]],
    np.float32,
)


class FaceEnhancer:
    size = 512

    def __init__(self, registry: ModelRegistry, name: str = "gfpgan_1.4") -> None:
        self.name = name
        self.session = registry.session(name)
        self.inputs = self.session.get_inputs()
        self._mask = box_mask(self.size, blur=0.3, padding=(0.0, 0.0, 0.0, 0.0))

    def enhance(self, frame: np.ndarray, face: DetectedFace, blend: float = 0.8, fidelity: float = 0.7) -> np.ndarray:
        """`blend` 0..1 mezcla con la cara sin restaurar; `fidelity` (CodeFormer) 0 = más restauración, 1 = más fiel."""
        if blend <= 0:
            return frame
        affine = cv2.estimateAffinePartial2D(face.kps, FFHQ_TEMPLATE * self.size, method=cv2.LMEDS)[0]
        if affine is None:
            return frame
        crop = cv2.warpAffine(frame, affine, (self.size, self.size), borderMode=cv2.BORDER_REPLICATE, flags=cv2.INTER_AREA)
        x = (crop[:, :, ::-1].astype(np.float32) / 255.0 - 0.5) / 0.5
        feed: dict[str, np.ndarray] = {}
        for inp in self.inputs:
            if inp.name == "weight":  # CodeFormer
                feed[inp.name] = np.array([fidelity], dtype=np.float64)
            else:
                feed[inp.name] = x.transpose(2, 0, 1)[None].astype(np.float32)
        out = self.session.run(None, feed)[0][0]
        restored = ((out.transpose(1, 2, 0).clip(-1, 1) + 1) / 2 * 255).round().astype(np.uint8)[:, :, ::-1]
        restored = cv2.addWeighted(restored, blend, crop, 1 - blend, 0)
        return paste_back(frame, restored, affine, self._mask)
