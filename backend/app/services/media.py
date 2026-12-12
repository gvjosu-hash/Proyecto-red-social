"""Alta de targets (imagen/vídeo) y de identidades fuente."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np

from ..config import get_settings
from ..pipeline.analyser import mean_identity
from ..pipeline.types import DetectedFace
from ..schemas import SourceIdentity, TargetFace, TargetMedia
from . import storage
from .engine import get_pipeline

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
VIDEO_EXT = {".mp4", ".mov", ".webm", ".mkv", ".avi"}


class MediaError(ValueError):
    """Error de validación con mensaje para el usuario."""


def now() -> datetime:
    return datetime.now(timezone.utc)


def decode_image(data: bytes) -> np.ndarray:
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise MediaError("No se pudo leer la imagen (formato no soportado o archivo dañado).")
    return limit_size(img)


def limit_size(img: np.ndarray) -> np.ndarray:
    m = get_settings().max_image_side
    h, w = img.shape[:2]
    if max(h, w) > m:
        k = m / max(h, w)
        img = cv2.resize(img, (round(w * k), round(h * k)), interpolation=cv2.INTER_AREA)
    return img


def face_thumb(img: np.ndarray, face: DetectedFace, size: int = 160) -> np.ndarray:
    x1, y1, x2, y2 = face.bbox
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    half = max(x2 - x1, y2 - y1) * 0.75
    h, w = img.shape[:2]
    a, b = int(max(0, cx - half)), int(max(0, cy - half))
    c, d = int(min(w, cx + half)), int(min(h, cy + half))
    crop = img[b:d, a:c]
    return cv2.resize(crop, (size, size), interpolation=cv2.INTER_AREA) if crop.size else np.zeros((size, size, 3), np.uint8)


# ------------------------------------------------------------------ targets
def create_target(data: bytes, filename: str, template: bool = False) -> TargetMedia:
    ext = Path(filename).suffix.lower()
    s = get_settings()
    if len(data) > s.max_upload_mb * 1024 * 1024:
        raise MediaError(f"El archivo supera {s.max_upload_mb} MB.")
    if ext not in IMAGE_EXT | VIDEO_EXT:
        raise MediaError("Formato no soportado. Usa JPG, PNG, WEBP o un vídeo MP4/MOV/WEBM.")
    tid = storage.new_id()
    d = storage.item_dir("targets", tid, create=True)
    try:
        if ext in IMAGE_EXT:
            img = decode_image(data)
            original = d / "original.png"
            cv2.imwrite(str(original), img)
            kind, duration = "image", None
        else:
            original = d / f"original{ext}"
            original.write_bytes(data)
            img, duration = _video_reference(original, s.max_video_seconds)
            kind = "video"
        preview = d / "preview.jpg"
        cv2.imwrite(str(preview), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
        faces = get_pipeline().analyser.detect(img)
        (d / "faces").mkdir(exist_ok=True)
        face_meta = []
        embeddings = []
        for i, f in enumerate(faces):
            cv2.imwrite(str(d / "faces" / f"{i}.jpg"), face_thumb(img, f))
            face_meta.append(f.to_dict())
            embeddings.append(f.embedding if f.embedding is not None else np.zeros(512, np.float32))
        if embeddings:
            np.save(d / "embeddings.npy", np.stack(embeddings))
        meta = {
            "id": tid, "name": Path(filename).name[:120], "kind": kind, "original": original.name,
            "width": int(img.shape[1]), "height": int(img.shape[0]), "duration": duration,
            "faces": face_meta, "created_at": now().isoformat(), "template": template,
        }
        storage.write_json(d / "meta.json", meta)
        return target_from_meta(d, meta)
    except Exception:
        storage.delete("targets", tid)
        raise


def _video_reference(path: Path, max_seconds: float) -> tuple[np.ndarray, float]:
    cap = cv2.VideoCapture(str(path))
    try:
        if not cap.isOpened():
            raise MediaError("No se pudo abrir el vídeo.")
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        frames = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
        duration = float(frames / fps) if frames else 0.0
        if duration > max_seconds + 0.5:
            raise MediaError(f"El vídeo dura {duration:.0f} s; el máximo es {max_seconds:.0f} s.")
        # fotograma de referencia: el primero (es el que se usa para mapear caras)
        ok, frame = cap.read()
        if not ok:
            raise MediaError("El vídeo no tiene fotogramas legibles.")
        return limit_size(frame), duration
    finally:
        cap.release()


def target_from_meta(d: Path, meta: dict) -> TargetMedia:
    faces = [
        TargetFace(id=i, bbox=f["bbox"], score=f["score"], age=f.get("age"), gender=f.get("gender"),
                   thumb_url=storage.file_url(d / "faces" / f"{i}.jpg"))
        for i, f in enumerate(meta["faces"])
    ]
    return TargetMedia(
        id=meta["id"], name=meta["name"], kind=meta["kind"], url=storage.file_url(d / meta["original"]),
        preview_url=storage.file_url(d / "preview.jpg"), width=meta["width"], height=meta["height"],
        duration=meta.get("duration"), faces=faces, created_at=meta["created_at"], template=meta.get("template", False),
    )


def get_target(tid: str) -> TargetMedia:
    d = storage.item_dir("targets", tid)
    return target_from_meta(d, storage.read_json(d / "meta.json"))


def list_targets(limit: int = 30) -> list[TargetMedia]:
    out = []
    for d in storage.list_items("targets")[:limit]:
        try:
            out.append(target_from_meta(d, storage.read_json(d / "meta.json")))
        except (OSError, KeyError, ValueError):
            continue
    return out


# ------------------------------------------------------------------ fuentes
def create_source(files: list[tuple[bytes, str]], name: str) -> SourceIdentity:
    s = get_settings()
    if not files:
        raise MediaError("Sube al menos una foto.")
    if len(files) > s.max_source_photos:
        raise MediaError(f"Máximo {s.max_source_photos} fotos por identidad.")
    analyser = get_pipeline().analyser
    sid = storage.new_id()
    d = storage.item_dir("sources", sid, create=True)
    (d / "photos").mkdir()
    embeddings: list[np.ndarray] = []
    best: tuple[float, np.ndarray, DetectedFace] | None = None
    try:
        for i, (data, filename) in enumerate(files):
            if Path(filename).suffix.lower() not in IMAGE_EXT:
                raise MediaError(f"«{filename}» no es una imagen.")
            img = decode_image(data)
            face = analyser.largest(img)
            if face is None or face.embedding is None:
                continue
            embeddings.append(face.embedding)
            cv2.imwrite(str(d / "photos" / f"{i}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 92])
            # miniatura: la foto con la cara más grande y nítida
            quality = face.area * face.score
            if best is None or quality > best[0]:
                best = (quality, img, face)
        if not embeddings or best is None:
            raise MediaError("No se detectó ninguna cara en las fotos. Usa fotos con la cara visible y de frente.")
        np.save(d / "embedding.npy", mean_identity(embeddings))
        cv2.imwrite(str(d / "thumb.jpg"), face_thumb(best[1], best[2], 192))
        meta = {
            "id": sid, "name": (name.strip() or "Persona")[:60], "photos": len(files),
            "faces_found": len(embeddings), "created_at": now().isoformat(),
        }
        storage.write_json(d / "meta.json", meta)
        return source_from_meta(d, meta)
    except Exception:
        storage.delete("sources", sid)
        raise


def source_from_meta(d: Path, meta: dict) -> SourceIdentity:
    return SourceIdentity(thumb_url=storage.file_url(d / "thumb.jpg"), **meta)


def list_sources() -> list[SourceIdentity]:
    out = []
    for d in storage.list_items("sources"):
        try:
            out.append(source_from_meta(d, storage.read_json(d / "meta.json")))
        except (OSError, KeyError, ValueError):
            continue
    return out


def source_embedding(sid: str) -> np.ndarray:
    return np.load(storage.item_dir("sources", sid) / "embedding.npy")
