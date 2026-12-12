"""Pipeline único por proceso (los modelos se cargan una sola vez)."""

from __future__ import annotations

from functools import lru_cache

from ..config import get_settings
from ..pipeline import FaceSwapPipeline
from ..pipeline.models import ModelRegistry, available_providers


@lru_cache
def get_registry() -> ModelRegistry:
    s = get_settings()
    return ModelRegistry(s.models_dir, available_providers(s.execution_provider), s.auto_download_models)


@lru_cache
def get_pipeline() -> FaceSwapPipeline:
    s = get_settings()
    return FaceSwapPipeline(get_registry(), det_size=s.det_size, det_thresh=s.det_thresh)
