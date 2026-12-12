"""
Almacenamiento temporal en disco (volumen compartido entre API y worker).

    storage/
      targets/<id>/   original.<ext>, preview.jpg, meta.json, faces/<n>.jpg
      sources/<id>/   photos/<n>.jpg, thumb.jpg, embedding.npy, meta.json
      jobs/<id>/      job.json, result.<ext>, preview.jpg

Los ficheros JSON se escriben de forma atómica (fichero temporal + rename),
así API y worker pueden leer/escribir a la vez sin bloqueos. Para S3 basta
con otra implementación de estas mismas funciones.
"""

from __future__ import annotations

import json
import os
import shutil
import time
import uuid
from pathlib import Path
from typing import Any

from ..config import get_settings

KINDS = ("targets", "sources", "jobs")


def root() -> Path:
    return get_settings().storage_dir


def new_id() -> str:
    return uuid.uuid4().hex


def safe_id(value: str) -> str:
    """Los ids son hex de uuid4: rechaza cualquier otra cosa (evita path traversal)."""
    if len(value) != 32 or any(c not in "0123456789abcdef" for c in value):
        raise KeyError(value)
    return value


def item_dir(kind: str, item_id: str, create: bool = False) -> Path:
    assert kind in KINDS
    d = root() / kind / safe_id(item_id)
    if create:
        d.mkdir(parents=True, exist_ok=True)
    elif not d.is_dir():
        raise KeyError(item_id)
    return d


def write_json(path: Path, data: dict[str, Any]) -> None:
    tmp = path.with_suffix(f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(data, default=str, ensure_ascii=False))
    tmp.replace(path)


def read_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text())


def list_items(kind: str) -> list[Path]:
    base = root() / kind
    if not base.is_dir():
        return []
    dirs = [d for d in base.iterdir() if d.is_dir() and ((d / "meta.json").exists() or (d / "job.json").exists())]
    return sorted(dirs, key=lambda d: d.stat().st_mtime, reverse=True)


def delete(kind: str, item_id: str) -> None:
    shutil.rmtree(item_dir(kind, item_id), ignore_errors=True)


def file_url(path: Path) -> str:
    """URL pública de un fichero del almacenamiento (servido en /files)."""
    rel = path.relative_to(root()).as_posix()
    return f"{get_settings().public_base_url}/files/{rel}?v={int(path.stat().st_mtime)}"


def cleanup(ttl_hours: float) -> int:
    """Borra lo que tenga más de `ttl_hours` (salvo plantillas). Devuelve cuántos elementos."""
    limit = time.time() - ttl_hours * 3600
    removed = 0
    for kind in KINDS:
        base = root() / kind
        if not base.is_dir():
            continue
        for d in base.iterdir():
            meta = d / "meta.json"
            if meta.exists():
                try:
                    if read_json(meta).get("template"):
                        continue
                except (ValueError, OSError):
                    pass
            if d.stat().st_mtime < limit:
                shutil.rmtree(d, ignore_errors=True)
                removed += 1
    return removed
