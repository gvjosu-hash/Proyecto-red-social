"""Estado del servicio y modelos."""

from __future__ import annotations

from fastapi import APIRouter

from ..config import get_settings
from ..pipeline.models import MODELS
from ..schemas import Health, ModelInfo
from ..services.engine import get_registry

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/health", response_model=Health)
async def health() -> Health:
    s = get_settings()
    reg = get_registry()
    return Health(
        status="ok",
        device=reg.device,
        providers=reg.providers,
        queue_mode=s.queue_mode,
        require_consent=s.require_consent,
        models=[
            ModelInfo(name=m.name, kind=m.kind, available=reg.is_available(m.name), size_mb=m.size_mb, license=m.license, description=m.description)
            for m in MODELS.values()
        ],
        limits={"max_upload_mb": s.max_upload_mb, "max_video_seconds": s.max_video_seconds, "max_source_photos": s.max_source_photos},
    )
