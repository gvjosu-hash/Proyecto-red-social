"""Fixtures: almacenamiento temporal y pipeline falso (los tests no necesitan modelos)."""

from __future__ import annotations

import os
import time
from collections.abc import Iterator
from pathlib import Path

import cv2
import numpy as np
import pytest

_TMP = Path(os.environ.get("PYTEST_STORAGE", "/tmp/faceswap-tests"))
os.environ.setdefault("STORAGE_DIR", str(_TMP / "storage"))
os.environ.setdefault("MODELS_DIR", str(_TMP / "models"))
os.environ.setdefault("TEMPLATES_DIR", str(_TMP / "templates"))
os.environ["QUEUE_MODE"] = "inline"
os.environ["AUTO_DOWNLOAD_MODELS"] = "false"

from app.pipeline.types import DetectedFace  # noqa: E402


class FakeAnalyser:
    def detect(self, img: np.ndarray, max_faces: int = 0) -> list[DetectedFace]:
        h, w = img.shape[:2]
        if img.mean() < 5:  # imagen negra = sin caras
            return []
        faces = []
        for cx in (w * 0.3, w * 0.7):
            s = w * 0.1
            kps = np.array([[cx - s / 3, h / 2 - s / 4], [cx + s / 3, h / 2 - s / 4], [cx, h / 2], [cx - s / 4, h / 2 + s / 3], [cx + s / 4, h / 2 + s / 3]], np.float32)
            emb = np.random.RandomState(int(cx)).randn(512).astype(np.float32)
            faces.append(DetectedFace(np.array([cx - s, h / 2 - s, cx + s, h / 2 + s], np.float32), kps, 0.9, emb / np.linalg.norm(emb)))
        return faces

    def largest(self, img: np.ndarray) -> DetectedFace | None:
        f = self.detect(img)
        return f[0] if f else None


class FakePipeline:
    analyser = FakeAnalyser()

    def swap_faces(self, frame, assignments, preset, progress=lambda *_: None):  # type: ignore[no-untyped-def]
        progress(0.5, "fake")
        out = frame.copy()
        for a in assignments:
            x1, y1, x2, y2 = a.target.bbox.astype(int)
            out[y1:y2, x1:x2] = 255 - out[y1:y2, x1:x2]
        return out


@pytest.fixture(autouse=True)
def fake_pipeline(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    from app.services import engine, jobs, media

    fake = FakePipeline()
    monkeypatch.setattr(media, "get_pipeline", lambda: fake)
    monkeypatch.setattr(jobs, "get_pipeline", lambda: fake)
    monkeypatch.setattr(engine, "get_pipeline", lambda: fake)
    yield


@pytest.fixture
def client():  # type: ignore[no-untyped-def]
    from fastapi.testclient import TestClient

    from app.main import app

    return TestClient(app)


def png_bytes(color: int = 128, size: tuple[int, int] = (320, 240)) -> bytes:
    """Imagen de prueba; color 0 = negra (el analizador falso no ve caras)."""
    img = np.full((size[1], size[0], 3), color, np.uint8)
    if color:
        cv2.circle(img, (size[0] // 2, size[1] // 2), 40, (30, 60, 200), -1)
    return cv2.imencode(".png", img)[1].tobytes()


def wait_job(client, job_id: str, timeout: float = 10.0) -> dict:  # type: ignore[no-untyped-def]
    t = time.time()
    while time.time() - t < timeout:
        j = client.get(f"/api/jobs/{job_id}").json()
        if j["status"] in ("done", "error"):
            return j
        time.sleep(0.05)
    raise AssertionError("timeout")
