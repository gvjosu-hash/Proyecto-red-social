"""Targets: la imagen o el vídeo sobre el que se hace el swap."""

from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from ..config import get_settings
from ..schemas import TargetMedia, Template
from ..services import media, storage
from .deps import not_found, read_upload

router = APIRouter(prefix="/api", tags=["targets"])


@router.post("/targets", response_model=TargetMedia, status_code=201, summary="Subir target y detectar caras")
async def upload_target(file: UploadFile = File(...)) -> TargetMedia:
    data = await read_upload(file)
    try:
        # la detección es CPU/GPU: fuera del event loop
        return await run_in_threadpool(media.create_target, data, file.filename or "target.png")
    except media.MediaError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/targets", response_model=list[TargetMedia], summary="Targets recientes")
async def recent_targets(limit: int = 30) -> list[TargetMedia]:
    return await run_in_threadpool(media.list_targets, min(limit, 100))


@router.get("/targets/{target_id}", response_model=TargetMedia)
async def get_target(target_id: str) -> TargetMedia:
    try:
        return media.get_target(target_id)
    except KeyError as e:
        raise not_found("El target") from e


@router.delete("/targets/{target_id}", status_code=204)
async def delete_target(target_id: str) -> None:
    try:
        storage.delete("targets", target_id)
    except KeyError as e:
        raise not_found("El target") from e


# ------------------------------------------------------------------ plantillas
@router.get("/templates", response_model=list[Template], summary="Imágenes de ejemplo del servidor")
async def templates() -> list[Template]:
    d = get_settings().templates_dir
    if not d.is_dir():
        return []
    files = sorted(p for p in d.iterdir() if p.suffix.lower() in media.IMAGE_EXT)
    return [Template(name=p.name, url=f"{get_settings().public_base_url}/template-files/{p.name}") for p in files]


class FromTemplate(BaseModel):
    name: str


@router.post("/targets/from-template", response_model=TargetMedia, status_code=201)
async def target_from_template(body: FromTemplate) -> TargetMedia:
    d = get_settings().templates_dir.resolve()
    p = (d / body.name).resolve()
    if p.parent != d or not p.is_file():
        raise not_found("La plantilla")
    try:
        return await run_in_threadpool(media.create_target, p.read_bytes(), p.name, True)
    except media.MediaError as e:
        raise HTTPException(400, str(e)) from e
