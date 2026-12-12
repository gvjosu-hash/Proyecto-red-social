"""
Worker Celery. Arranque:

    celery -A app.worker worker --loglevel=info --concurrency=1

Concurrency 1 a propósito: una GPU procesa un trabajo cada vez (los modelos
ya ocupan varios GB de VRAM); para más rendimiento, más workers/GPUs.
"""

from __future__ import annotations

import logging

from celery import Celery
from celery.signals import worker_process_init

from .config import get_settings

settings = get_settings()

celery_app = Celery("faceswap", broker=settings.redis_url, backend=None)
celery_app.conf.update(
    task_acks_late=True,  # si el worker muere, el trabajo vuelve a la cola
    worker_prefetch_multiplier=1,
    task_reject_on_worker_lost=True,
    broker_connection_retry_on_startup=True,
    task_time_limit=60 * 30,
)


@worker_process_init.connect
def _warmup(**_: object) -> None:
    """Carga los modelos al arrancar el worker, no con el primer trabajo."""
    from .services.engine import get_pipeline

    logging.getLogger(__name__).info("Precargando modelos…")
    get_pipeline().warmup()


@celery_app.task(name="faceswap.run_job")
def run_job_task(job_id: str) -> None:
    from .services.jobs import run_job

    run_job(job_id)
