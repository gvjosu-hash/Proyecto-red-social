"""
FaceSwap Studio — API.

    uvicorn app.main:app --reload

Documentación interactiva en /docs.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .api import jobs, sources, system, targets
from .config import get_settings
from .services import storage

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("faceswap")


async def _cleanup_loop() -> None:
    s = get_settings()
    while True:
        try:
            n = await asyncio.to_thread(storage.cleanup, s.file_ttl_hours)
            if n:
                log.info("Limpieza: %d elementos caducados eliminados", n)
        except Exception:  # noqa: BLE001
            log.exception("Fallo en la limpieza de temporales")
        await asyncio.sleep(s.cleanup_interval_minutes * 60)


@contextlib.asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    task = asyncio.create_task(_cleanup_loop())
    yield
    task.cancel()


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(title=s.app_name, version="1.0.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware, allow_origins=s.cors_origins, allow_credentials=False, allow_methods=["*"], allow_headers=["*"]
    )
    for r in (system.router, targets.router, sources.router, jobs.router):
        app.include_router(r)
    for kind in storage.KINDS:
        (s.storage_dir / kind).mkdir(parents=True, exist_ok=True)
    app.mount("/files", StaticFiles(directory=s.storage_dir), name="files")
    if s.templates_dir.is_dir():
        app.mount("/template-files", StaticFiles(directory=s.templates_dir), name="templates")

    @app.exception_handler(Exception)
    async def unhandled(_: Request, exc: Exception) -> JSONResponse:
        log.exception("Error no controlado: %s", exc)
        return JSONResponse({"detail": "Error interno del servidor."}, status_code=500)

    return app


app = create_app()
