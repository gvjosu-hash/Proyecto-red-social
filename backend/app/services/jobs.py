"""
Trabajos de face swap: alta, consulta, historial y ejecución.

El estado de cada trabajo vive en `jobs/<id>/job.json` (volumen compartido),
así API y worker no necesitan otra base de datos. La cola decide *dónde* se
ejecuta `run_job`: en un worker Celery (producción) o en un hilo del propio
servidor (desarrollo sin Redis).
"""

from __future__ import annotations

import logging
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, PngImagePlugin

from ..config import get_settings
from ..pipeline import PRESETS, QualityPreset, SwapAssignment
from ..pipeline.types import DetectedFace
from ..schemas import Job, JobCreate, SwapOptions
from . import media, storage
from .engine import get_pipeline

log = logging.getLogger(__name__)

_executor: ThreadPoolExecutor | None = None


class JobError(ValueError):
    """Petición de trabajo inválida (400)."""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ------------------------------------------------------------------ API
def create_job(req: JobCreate) -> Job:
    s = get_settings()
    if s.require_consent and not req.consent:
        raise JobError("Confirma que tienes permiso de las personas cuyas caras vas a usar.")
    try:
        target = media.get_target(req.target_id)
    except KeyError as e:
        raise JobError("El target no existe o ha caducado.") from e
    face_ids = {f.id for f in target.faces}
    seen: set[int] = set()
    for p in req.pairs:
        if p.target_face_id not in face_ids:
            raise JobError(f"La cara {p.target_face_id} no existe en el target.")
        if p.target_face_id in seen:
            raise JobError(f"La cara {p.target_face_id} está asignada dos veces.")
        seen.add(p.target_face_id)
        try:
            storage.item_dir("sources", p.source_id)
        except KeyError as e:
            raise JobError("Una de las caras fuente no existe o ha caducado.") from e

    jid = storage.new_id()
    d = storage.item_dir("jobs", jid, create=True)
    now = _now()
    job = Job(
        id=jid, status="queued", stage="En cola", target_id=target.id, kind=target.kind, quality=req.quality,
        pairs=req.pairs, options=req.options, created_at=now, updated_at=now,
    )
    storage.write_json(d / "job.json", job.model_dump(mode="json"))
    enqueue(jid)
    return job


def get_job(jid: str) -> Job:
    d = storage.item_dir("jobs", jid)
    return Job.model_validate(storage.read_json(d / "job.json"))


def list_jobs(limit: int = 20) -> list[Job]:
    out: list[Job] = []
    for d in storage.list_items("jobs"):
        try:
            out.append(Job.model_validate(storage.read_json(d / "job.json")))
        except (OSError, ValueError):
            continue
    out.sort(key=lambda j: j.created_at, reverse=True)
    return out[:limit]


# ------------------------------------------------------------------ cola
def enqueue(jid: str) -> None:
    s = get_settings()
    if s.queue_mode == "celery":
        from ..worker import celery_app

        celery_app.send_task("faceswap.run_job", args=[jid])
    else:
        global _executor
        if _executor is None:
            # un solo hilo: los modelos (sobre todo en GPU) no se comparten bien en paralelo
            _executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="faceswap")
        _executor.submit(run_job, jid)


# ------------------------------------------------------------------ ejecución
class _JobUpdater:
    """Escribe el progreso en job.json sin saturar el disco (máx. ~4 veces/s)."""

    def __init__(self, jid: str) -> None:
        self.path = storage.item_dir("jobs", jid) / "job.json"
        self.data = storage.read_json(self.path)
        self._last = 0.0

    def update(self, force: bool = False, **fields: object) -> None:
        self.data.update(fields)
        self.data["updated_at"] = _now()
        t = time.time()
        if force or t - self._last > 0.25:
            storage.write_json(self.path, self.data)
            self._last = t


def resolve_preset(quality: str, options: SwapOptions | None) -> QualityPreset:
    p = PRESETS[quality]
    if not options:
        return p
    changes: dict[str, object] = {}
    if options.enhancer is not None:
        changes["enhancer"] = None if options.enhancer == "none" else options.enhancer
    for f in ("enhancer_blend", "pixel_boost", "color_match", "mask_blur", "region_mask"):
        v = getattr(options, f)
        if v is not None:
            changes[f] = v
    return replace(p, **changes)


def run_job(jid: str) -> None:
    """Ejecuta un trabajo (en el worker o en el hilo local). Nunca lanza: los errores quedan en el job."""
    upd = _JobUpdater(jid)
    t0 = time.time()
    try:
        upd.update(force=True, status="running", progress=0.02, stage="Cargando modelos")
        job = Job.model_validate(upd.data)
        tdir = storage.item_dir("targets", job.target_id)
        meta = storage.read_json(tdir / "meta.json")
        preset = resolve_preset(job.quality, job.options)
        pipe = get_pipeline()
        out_dir = storage.item_dir("jobs", jid)

        def progress(p: float, stage: str) -> None:
            upd.update(progress=round(0.05 + 0.9 * p, 4), stage=stage)

        sources = {p.source_id: media.source_embedding(p.source_id) for p in job.pairs}
        if meta["kind"] == "image":
            img = cv2.imread(str(tdir / meta["original"]))
            assigns = [
                SwapAssignment(DetectedFace.from_dict(meta["faces"][p.target_face_id]), sources[p.source_id]) for p in job.pairs
            ]
            result = pipe.swap_faces(img, assigns, preset, progress)
            result = _watermark(result)
            out = out_dir / "result.png"
            _save_png(result, out)
            cv2.imwrite(str(out_dir / "preview.jpg"), result, [cv2.IMWRITE_JPEG_QUALITY, 90])
        else:
            embs = np.load(tdir / "embeddings.npy")
            refs = [(embs[p.target_face_id], sources[p.source_id]) for p in job.pairs]
            out = out_dir / "result.mp4"
            pipe.swap_video(tdir / meta["original"], out, refs, preset, get_settings().max_video_seconds, progress)
            cap = cv2.VideoCapture(str(out))
            ok, frame = cap.read()
            cap.release()
            if ok:
                cv2.imwrite(str(out_dir / "preview.jpg"), frame, [cv2.IMWRITE_JPEG_QUALITY, 90])
        upd.update(
            force=True, status="done", progress=1.0, stage="Listo", result_url=storage.file_url(out),
            preview_url=storage.file_url(out_dir / "preview.jpg") if (out_dir / "preview.jpg").exists() else None,
            duration_ms=int((time.time() - t0) * 1000),
        )
    except Exception as e:  # noqa: BLE001 — cualquier fallo se reporta al usuario
        log.error("Trabajo %s falló: %s\n%s", jid, e, traceback.format_exc())
        msg = str(e) if isinstance(e, (ValueError, FileNotFoundError, KeyError)) else "Error interno al procesar la imagen."
        upd.update(force=True, status="error", stage="Error", error=msg, duration_ms=int((time.time() - t0) * 1000))


def _watermark(img: np.ndarray) -> np.ndarray:
    text = get_settings().watermark_text
    if not text:
        return img
    h, w = img.shape[:2]
    scale = max(0.4, w / 1600)
    th = max(1, int(scale * 2))
    (tw, tht), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, scale, th)
    org = (w - tw - int(16 * scale), h - int(16 * scale))
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, (0, 0, 0), th + 2, cv2.LINE_AA)
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, (255, 255, 255), th, cv2.LINE_AA)
    return img


def _save_png(img: np.ndarray, path: Path) -> None:
    """PNG con metadatos que lo identifican como contenido generado por IA."""
    info = PngImagePlugin.PngInfo()
    info.add_text("Software", get_settings().app_name)
    info.add_text("AI-Generated", "true")
    info.add_text("Description", "Imagen modificada con face swap (IA)")
    Image.fromarray(img[:, :, ::-1]).save(path, pnginfo=info, compress_level=6)
