"""Configuración central (variables de entorno, ver `.env.example`)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- servidor
    app_name: str = "FaceSwap Studio"
    cors_origins: list[str] = Field(default_factory=lambda: ["http://localhost:3000"])
    public_base_url: str = ""  # p. ej. https://api.midominio.com ; vacío = URLs relativas

    # --- almacenamiento
    storage_dir: Path = Path("./data/storage")
    models_dir: Path = Path("./data/models")
    templates_dir: Path = Path("./templates")
    file_ttl_hours: float = 24.0
    cleanup_interval_minutes: float = 15.0

    # --- límites
    max_upload_mb: int = 50
    max_image_side: int = 4096
    max_video_seconds: float = 15.0
    max_source_photos: int = 10

    # --- colas
    queue_mode: Literal["celery", "inline"] = "inline"
    redis_url: str = "redis://localhost:6379/0"

    # --- IA
    execution_provider: Literal["auto", "cuda", "cpu"] = "auto"
    auto_download_models: bool = True
    det_size: int = 640
    det_thresh: float = 0.5

    # --- uso responsable
    require_consent: bool = True
    watermark_text: str = ""  # texto visible opcional en las salidas


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    for d in (s.storage_dir, s.models_dir):
        d.mkdir(parents=True, exist_ok=True)
    return s
