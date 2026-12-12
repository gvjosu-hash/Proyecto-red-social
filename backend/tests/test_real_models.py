"""
Integración con los modelos reales. Se salta si no están descargados:

    REAL_MODELS_DIR=./data/models SAMPLE_SOURCE=yo.jpg SAMPLE_TARGET=escena.jpg pytest tests/test_real_models.py
"""

from __future__ import annotations

import os
from pathlib import Path

import cv2
import pytest

MODELS = os.environ.get("REAL_MODELS_DIR")
SRC = os.environ.get("SAMPLE_SOURCE")
TGT = os.environ.get("SAMPLE_TARGET")

pytestmark = pytest.mark.skipif(not (MODELS and SRC and TGT), reason="sin modelos/imágenes reales")


@pytest.mark.parametrize("quality", ["fast", "balanced"])
def test_swap_changes_identity(quality: str) -> None:
    from app.pipeline import PRESETS, FaceSwapPipeline, SwapAssignment
    from app.pipeline.models import ModelRegistry, available_providers

    pipe = FaceSwapPipeline(ModelRegistry(Path(MODELS), available_providers(), auto_download=False))
    src = pipe.analyser.largest(cv2.imread(SRC))
    tgt_img = cv2.imread(TGT)
    tgt = pipe.analyser.largest(tgt_img)
    assert src is not None and tgt is not None
    out = pipe.swap_faces(tgt_img, [SwapAssignment(tgt, src.embedding)], PRESETS[quality])
    new = pipe.analyser.largest(out)
    assert new is not None
    assert float(new.embedding @ src.embedding) > 0.5  # ahora se parece a la fuente
    assert float(new.embedding @ src.embedding) > float(tgt.embedding @ src.embedding) + 0.3
