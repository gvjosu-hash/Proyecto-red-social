"""Piezas del pipeline que no necesitan modelos."""

from __future__ import annotations

import cv2
import numpy as np

from app.pipeline.analyser import mean_identity
from app.pipeline.blending import box_mask, face_mask, match_color, paste_back
from app.pipeline.swapper import arcface_affine
from app.services.jobs import resolve_preset
from app.schemas import SwapOptions


def test_masks_shape_and_range() -> None:
    for m in (box_mask(256), face_mask(256)):
        assert m.shape == (256, 256) and m.min() >= 0 and m.max() <= 1
    fm = face_mask(256)
    assert fm[150, 128] > 0.9  # centro de la cara
    assert fm[5, 128] < 0.01  # parte alta de la frente
    assert fm[128, 2] < 0.01  # borde


def test_paste_back_roundtrip() -> None:
    frame = np.zeros((300, 400, 3), np.uint8)
    kps = np.array([[180, 140], [220, 140], [200, 165], [185, 185], [215, 185]], np.float32)
    m = arcface_affine(kps, 128)
    crop = np.full((128, 128, 3), 200, np.uint8)
    out = paste_back(frame, crop, m, np.ones((128, 128), np.float32))
    assert out[160, 200].tolist() == [200, 200, 200]  # la cara se pegó en su sitio
    assert out[10, 10].tolist() == [0, 0, 0]  # el resto intacto


def test_arcface_alignment_maps_eyes_to_template() -> None:
    kps = np.array([[100, 100], [160, 102], [130, 140], [108, 170], [152, 170]], np.float32)
    m = arcface_affine(kps, 256)
    eyes = cv2.transform(kps[None, :2], m)[0]
    assert abs(eyes[0, 1] - eyes[1, 1]) < 3  # ojos a la misma altura en el recorte


def test_mean_identity_normalized() -> None:
    e = [np.random.randn(512).astype(np.float32) for _ in range(3)]
    m = mean_identity([x / np.linalg.norm(x) for x in e])
    assert abs(np.linalg.norm(m) - 1) < 1e-4


def test_match_color_moves_mean() -> None:
    src = np.full((64, 64, 3), (60, 60, 200), np.uint8)
    ref = np.full((64, 64, 3), (180, 160, 150), np.uint8)
    out = match_color(src, ref, np.ones((64, 64), np.float32), 1.0)
    assert np.abs(out.astype(int) - ref.astype(int)).mean() < np.abs(src.astype(int) - ref.astype(int)).mean() * 0.3


def test_preset_overrides() -> None:
    p = resolve_preset("balanced", SwapOptions(enhancer="none", pixel_boost=4))
    assert p.enhancer is None and p.pixel_boost == 4 and p.name == "balanced"
