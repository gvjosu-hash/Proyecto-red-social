"""Pipeline de face swap: detección → alineación → swap → blending → restauración."""

from .pipeline import FaceSwapPipeline, PRESETS, QualityPreset, SwapAssignment
from .types import DetectedFace

__all__ = ["FaceSwapPipeline", "PRESETS", "QualityPreset", "SwapAssignment", "DetectedFace"]
