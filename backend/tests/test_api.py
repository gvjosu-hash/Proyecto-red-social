"""Flujo completo de la API con el pipeline falso."""

from __future__ import annotations

from tests.conftest import png_bytes, wait_job


def test_health(client) -> None:  # type: ignore[no-untyped-def]
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert {m["name"] for m in body["models"]} >= {"inswapper_128", "gfpgan_1.4", "buffalo_l"}


def test_full_flow(client) -> None:  # type: ignore[no-untyped-def]
    r = client.post("/api/targets", files={"file": ("escena.png", png_bytes(), "image/png")})
    assert r.status_code == 201, r.text
    target = r.json()
    assert target["kind"] == "image" and len(target["faces"]) == 2
    assert client.get(target["faces"][0]["thumb_url"].split("?")[0]).status_code == 200

    r = client.post("/api/sources", files=[("files", ("a.png", png_bytes(120), "image/png")), ("files", ("b.png", png_bytes(140), "image/png"))], data={"name": "Yo"})
    assert r.status_code == 201, r.text
    source = r.json()
    assert source["faces_found"] == 2 and source["name"] == "Yo"

    body = {"target_id": target["id"], "pairs": [{"target_face_id": 1, "source_id": source["id"]}], "quality": "fast", "consent": True}
    r = client.post("/api/jobs", json=body)
    assert r.status_code == 202, r.text
    job = wait_job(client, r.json()["id"])
    assert job["status"] == "done", job
    res = client.get(job["result_url"].split("?")[0])
    assert res.status_code == 200 and res.content[:4] == b"\x89PNG"
    assert b"AI-Generated" in res.content  # metadato de contenido generado

    hist = client.get("/api/jobs").json()
    assert hist[0]["id"] == job["id"]


def test_consent_required(client) -> None:  # type: ignore[no-untyped-def]
    t = client.post("/api/targets", files={"file": ("e.png", png_bytes(), "image/png")}).json()
    s = client.post("/api/sources", files=[("files", ("a.png", png_bytes(), "image/png"))]).json()
    r = client.post("/api/jobs", json={"target_id": t["id"], "pairs": [{"target_face_id": 0, "source_id": s["id"]}]})
    assert r.status_code == 400 and "permiso" in r.json()["detail"]


def test_validation_errors(client) -> None:  # type: ignore[no-untyped-def]
    assert client.post("/api/targets", files={"file": ("x.txt", b"hola", "text/plain")}).status_code == 400
    assert client.post("/api/targets", files={"file": ("x.png", b"no-es-png", "image/png")}).status_code == 400
    # foto sin cara
    r = client.post("/api/sources", files=[("files", ("n.png", png_bytes(0), "image/png"))])
    assert r.status_code == 400 and "cara" in r.json()["detail"]
    # cara inexistente / duplicada
    t = client.post("/api/targets", files={"file": ("e.png", png_bytes(), "image/png")}).json()
    s = client.post("/api/sources", files=[("files", ("a.png", png_bytes(), "image/png"))]).json()
    bad = {"target_id": t["id"], "pairs": [{"target_face_id": 7, "source_id": s["id"]}], "consent": True}
    assert client.post("/api/jobs", json=bad).status_code == 400
    dup = {"target_id": t["id"], "pairs": [{"target_face_id": 0, "source_id": s["id"]}] * 2, "consent": True}
    assert client.post("/api/jobs", json=dup).status_code == 400
    # ids no válidos (path traversal)
    assert client.get("/api/jobs/..%2F..%2Fetc").status_code == 404
    assert client.get("/api/targets/zzz").status_code == 404


def test_cleanup_keeps_recent(client) -> None:  # type: ignore[no-untyped-def]
    from app.services import storage

    client.post("/api/targets", files={"file": ("e.png", png_bytes(), "image/png")})
    assert storage.cleanup(ttl_hours=1) == 0
    assert storage.cleanup(ttl_hours=-1) > 0
