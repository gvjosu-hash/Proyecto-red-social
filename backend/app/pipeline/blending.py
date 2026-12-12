"""Máscaras y pegado de la cara generada sobre la imagen (solo en la región afectada)."""

from __future__ import annotations

import cv2
import numpy as np


def box_mask(size: int, blur: float = 0.3, padding: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)) -> np.ndarray:
    """
    Máscara rectangular con bordes difuminados para el recorte alineado.
    `blur` (0..1) controla el ancho del degradado; `padding` (arriba, derecha,
    abajo, izquierda) en fracción del tamaño recorta zonas (p. ej. la frente).
    """
    blur_amount = int(size * 0.5 * blur)
    blur_area = max(blur_amount // 2, 1)
    m = np.ones((size, size), np.float32)
    t, r, b, l = (int(size * p) for p in padding)
    m[: max(blur_area, t), :] = 0
    m[-max(blur_area, b):, :] = 0
    m[:, : max(blur_area, l)] = 0
    m[:, -max(blur_area, r):] = 0
    if blur_amount > 0:
        m = cv2.GaussianBlur(m, (0, 0), blur_amount * 0.25)
    return m


def face_mask(size: int, blur: float = 0.3, padding_top: float = 0.0) -> np.ndarray:
    """
    Máscara para un recorte alineado con la plantilla ArcFace: elipse que cubre
    de las cejas a la barbilla y de mejilla a mejilla (sin las esquinas de la
    frente, donde el modelo de swap tiende a "inventar" pelo), multiplicada por
    la máscara rectangular difuminada.
    """
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / size
    cy = 0.56 + padding_top * 0.5
    ry = 0.50 - padding_top * 0.5
    d = ((xx - 0.5) / 0.43) ** 2 + ((yy - cy) / ry) ** 2
    feather = max(0.05, blur * 0.6)
    ell = np.clip((1.0 - d) / feather, 0.0, 1.0)
    ell = ell * ell * (3 - 2 * ell)
    # la parte alta de la frente se desvanece: allí el modelo reproduce el
    # nacimiento del pelo de la fuente, que no encaja con el pelo del target
    top = 0.12 + padding_top
    ramp = np.clip((yy - top) / 0.14, 0.0, 1.0)
    ramp = ramp * ramp * (3 - 2 * ramp)
    return ell * ramp * box_mask(size, blur=blur * 0.5)


def paste_back(frame: np.ndarray, crop: np.ndarray, affine: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """
    Deshace la alineación (afín inversa) y mezcla `crop` sobre `frame` con
    `mask`. Solo se transforma el rectángulo que ocupa la cara, no la imagen
    completa (importante con imágenes grandes o vídeo).
    """
    h, w = frame.shape[:2]
    s = crop.shape[0]
    inv = cv2.invertAffineTransform(affine)
    corners = np.array([[0, 0], [s, 0], [s, s], [0, s]], np.float32)
    pts = corners @ inv[:, :2].T + inv[:, 2]
    x0 = max(0, int(np.floor(pts[:, 0].min())) - 2)
    y0 = max(0, int(np.floor(pts[:, 1].min())) - 2)
    x1 = min(w, int(np.ceil(pts[:, 0].max())) + 2)
    y1 = min(h, int(np.ceil(pts[:, 1].max())) + 2)
    if x1 <= x0 or y1 <= y0:
        return frame
    roi_inv = inv.copy()
    roi_inv[:, 2] -= (x0, y0)
    size = (x1 - x0, y1 - y0)
    warped = cv2.warpAffine(crop, roi_inv, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    m = cv2.warpAffine(mask, roi_inv, size, flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    m = np.clip(m, 0, 1)[..., None]
    out = frame.copy()
    roi = out[y0:y1, x0:x1].astype(np.float32)
    out[y0:y1, x0:x1] = (warped.astype(np.float32) * m + roi * (1 - m)).round().clip(0, 255).astype(np.uint8)
    return out


def match_color(src: np.ndarray, ref: np.ndarray, mask: np.ndarray, strength: float = 1.0) -> np.ndarray:
    """
    Igualación de color (media/desviación en Lab) de `src` hacia `ref` dentro
    de `mask`, ambos recortes alineados del mismo tamaño. Corrige deriva de
    tono del modelo de swap sin tocar la textura.
    """
    if strength <= 0:
        return src
    w = (mask > 0.5).astype(np.float32)
    if w.sum() < 50:
        return src
    a = cv2.cvtColor(src, cv2.COLOR_BGR2LAB).astype(np.float32)
    b = cv2.cvtColor(ref, cv2.COLOR_BGR2LAB).astype(np.float32)
    out = a.copy()
    for c in range(3):
        ma, sa = _wstats(a[..., c], w)
        mb, sb = _wstats(b[..., c], w)
        scale = np.clip(sb / (sa + 1e-6), 0.7, 1.4) if c == 0 else 1.0
        out[..., c] = (a[..., c] - ma) * scale + mb
    out = a + (out - a) * strength
    return cv2.cvtColor(out.clip(0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)


def _wstats(x: np.ndarray, w: np.ndarray) -> tuple[float, float]:
    s = float(w.sum())
    m = float((x * w).sum() / s)
    v = float((((x - m) ** 2) * w).sum() / s)
    return m, float(np.sqrt(v))
