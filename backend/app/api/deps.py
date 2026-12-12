"""Utilidades comunes de los endpoints."""

from __future__ import annotations

from fastapi import HTTPException, UploadFile

from ..config import get_settings


async def read_upload(file: UploadFile) -> bytes:
    """Lee un upload respetando el límite de tamaño (sin cargar más de lo permitido)."""
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"El archivo supera {get_settings().max_upload_mb} MB.")
    if not data:
        raise HTTPException(400, "Archivo vacío.")
    return data


def not_found(what: str) -> HTTPException:
    return HTTPException(404, f"{what} no existe o ha caducado.")
