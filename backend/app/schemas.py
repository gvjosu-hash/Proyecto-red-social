"""Contratos de la API (Pydantic). El frontend replica estos tipos en `lib/types.ts`."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

MediaKind = Literal["image", "video"]
Quality = Literal["fast", "balanced", "ultra"]
JobStatus = Literal["queued", "running", "done", "error"]


class TargetFace(BaseModel):
    id: int
    bbox: list[float] = Field(description="x1, y1, x2, y2 en píxeles del target")
    score: float
    thumb_url: str
    age: int | None = None
    gender: Literal["M", "F"] | None = None


class TargetMedia(BaseModel):
    id: str
    name: str
    kind: MediaKind
    url: str
    preview_url: str = Field(description="Imagen (para vídeo: fotograma de referencia)")
    width: int
    height: int
    duration: float | None = None
    faces: list[TargetFace]
    created_at: datetime
    template: bool = False


class SourceIdentity(BaseModel):
    id: str
    name: str
    thumb_url: str
    photos: int
    faces_found: int
    created_at: datetime


class Template(BaseModel):
    name: str
    url: str


class FacePair(BaseModel):
    target_face_id: int
    source_id: str


class SwapOptions(BaseModel):
    """Ajustes finos opcionales; lo no indicado lo decide el preset de calidad."""

    enhancer: Literal["gfpgan_1.4", "codeformer", "none"] | None = None
    enhancer_blend: float | None = Field(default=None, ge=0, le=1)
    pixel_boost: Literal[1, 2, 4] | None = None
    color_match: float | None = Field(default=None, ge=0, le=1)
    mask_blur: float | None = Field(default=None, ge=0, le=1)
    region_mask: bool | None = None


class JobCreate(BaseModel):
    target_id: str
    pairs: list[FacePair] = Field(min_length=1)
    quality: Quality = "balanced"
    options: SwapOptions | None = None
    consent: bool = Field(default=False, description="El usuario confirma que tiene permiso para usar estas caras")


class Job(BaseModel):
    id: str
    status: JobStatus
    progress: float = 0.0
    stage: str = ""
    target_id: str
    kind: MediaKind = "image"
    quality: Quality
    pairs: list[FacePair]
    options: SwapOptions | None = None
    result_url: str | None = None
    preview_url: str | None = None
    error: str | None = None
    created_at: datetime
    updated_at: datetime
    duration_ms: int | None = None


class ModelInfo(BaseModel):
    name: str
    kind: str
    available: bool
    size_mb: int
    license: str
    description: str


class Health(BaseModel):
    status: Literal["ok"]
    device: str
    providers: list[str]
    queue_mode: str
    models: list[ModelInfo]
    require_consent: bool
    limits: dict[str, float]
