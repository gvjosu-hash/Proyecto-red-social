"""Trabajos de face swap (asíncronos: se crean, se consultan por polling)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool

from ..schemas import Job, JobCreate
from ..services import jobs, storage
from .deps import not_found

router = APIRouter(prefix="/api", tags=["jobs"])


@router.post("/jobs", response_model=Job, status_code=202, summary="Encolar un face swap")
async def create_job(body: JobCreate) -> Job:
    try:
        return await run_in_threadpool(jobs.create_job, body)
    except jobs.JobError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/jobs", response_model=list[Job], summary="Historial reciente")
async def list_jobs(limit: int = 20) -> list[Job]:
    return await run_in_threadpool(jobs.list_jobs, min(limit, 100))


@router.get("/jobs/{job_id}", response_model=Job)
async def get_job(job_id: str) -> Job:
    try:
        return jobs.get_job(job_id)
    except (KeyError, FileNotFoundError) as e:
        raise not_found("El trabajo") from e


@router.delete("/jobs/{job_id}", status_code=204)
async def delete_job(job_id: str) -> None:
    try:
        storage.delete("jobs", job_id)
    except KeyError as e:
        raise not_found("El trabajo") from e
