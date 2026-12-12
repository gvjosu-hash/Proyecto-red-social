"""
Segmentación facial (BiSeNet, 19 clases de CelebAMask-HQ). Se usa para la
máscara de región: de la cara generada solo se pega lo que es cara (piel,
cejas, ojos, nariz, boca); el pelo que el modelo de swap a veces "inventa"
en la frente o en las sienes se descarta y se ve el del target.
"""

from __future__ import annotations

import cv2
import numpy as np

from .models import ModelRegistry

# índices de CelebAMask-HQ
FACE_REGIONS = {"skin": 1, "l_brow": 2, "r_brow": 3, "l_eye": 4, "r_eye": 5, "nose": 10, "mouth": 11, "u_lip": 12, "l_lip": 13}
GLASSES = 6
HAIR = 17

_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
_STD = np.array([0.229, 0.224, 0.225], np.float32)


class FaceParser:
    size = 512

    def __init__(self, registry: ModelRegistry, name: str = "bisenet_resnet_34") -> None:
        self.session = registry.session(name)
        self.input = self.session.get_inputs()[0].name

    def labels(self, crop_bgr: np.ndarray) -> np.ndarray:
        """Mapa de clases (H, W) del recorte."""
        h, w = crop_bgr.shape[:2]
        x = cv2.resize(crop_bgr, (self.size, self.size), interpolation=cv2.INTER_LINEAR)[:, :, ::-1].astype(np.float32) / 255.0
        x = (x - _MEAN) / _STD
        out = self.session.run(None, {self.input: x.transpose(2, 0, 1)[None]})[0][0]
        lab = out.argmax(0).astype(np.uint8)
        return cv2.resize(lab, (w, h), interpolation=cv2.INTER_NEAREST)

    def region_mask(self, crop_bgr: np.ndarray, blur: float = 0.3) -> np.ndarray:
        """0..1: zonas de cara del recorte, con el borde suavizado."""
        lab = self.labels(crop_bgr)
        m = np.isin(lab, list(FACE_REGIONS.values())).astype(np.float32)
        size = crop_bgr.shape[0]
        # cerrar huecos pequeños (reflejos, barba rala) y suavizar
        k = max(3, int(size * 0.02) | 1)
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
        sigma = max(1.0, size * 0.02 * (0.5 + blur))
        m = cv2.GaussianBlur(m, (0, 0), sigma)
        # el blur reduce el valor en el borde: re-escalar para no "comerse" la cara
        return np.clip((m - 0.15) / 0.7, 0, 1)
