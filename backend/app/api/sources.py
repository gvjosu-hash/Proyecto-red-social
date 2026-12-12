"""Identidades fuente: una persona = una o varias fotos de su cara."""

from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool

from ..schemas import SourceIdentity
from ..services import media, storage
from .deps import not_found, read_upload

router = APIRouter(prefix="/api", tags=["sources"])


@router.post("/sources", response_model=SourceIdentity, status_code=201, summary="Crear identidad (1..N fotos)")
async def create_source(files: list[UploadFile] = File(...), name: str = Form("")) -> SourceIdentity:
    payload = [(await read_upload(f), f.filename or "foto.jpg") for f in files]
    try:
        return await run_in_threadpool(media.create_source, payload, name)
    except media.MediaError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/sources", response_model=list[SourceIdentity])
async def list_sources() -> list[SourceIdentity]:
    return await run_in_threadpool(media.list_sources)


@router.delete("/sources/{source_id}", status_code=204)
async def delete_source(source_id: str) -> None:
    try:
        storage.delete("sources", source_id)
    except KeyError as e:
        raise not_found("La identidad") from e
