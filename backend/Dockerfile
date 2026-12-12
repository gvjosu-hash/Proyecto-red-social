# ---------------------------------------------------------------------------
# Backend (API + worker). CPU por defecto; para GPU:
#   docker build --build-arg BASE_IMAGE=nvidia/cuda:12.6.3-cudnn-runtime-ubuntu24.04 \
#                --build-arg REQUIREMENTS=requirements-gpu.txt .
# (docker-compose.gpu.yml ya lo hace)
# ---------------------------------------------------------------------------
ARG BASE_IMAGE=ubuntu:24.04
FROM ${BASE_IMAGE}

ARG REQUIREMENTS=requirements.txt
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    NO_ALBUMENTATIONS_UPDATE=1 \
    PIP_NO_CACHE_DIR=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH=/opt/venv/bin:$PATH

# compiladores solo para construir insightface (extensión Cython); ffmpeg para vídeo
RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 python3-venv python3-dev build-essential ffmpeg libgl1 libglib2.0-0 curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN python3 -m venv $VIRTUAL_ENV
COPY requirements*.txt ./
# CA extra opcional (proxies corporativos): docker build --secret id=extra_ca,src=ca.crt …
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export PIP_CERT=/run/secrets/extra_ca; fi; \
    pip install --upgrade pip && pip install -r ${REQUIREMENTS}

COPY app ./app
COPY scripts ./scripts
COPY templates ./templates

RUN (userdel -r ubuntu 2>/dev/null || true) && useradd -m -u 1000 app && mkdir -p /data/storage /data/models && chown -R app /data /app
USER app

ENV STORAGE_DIR=/data/storage MODELS_DIR=/data/models TEMPLATES_DIR=/app/templates
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD curl -fs http://localhost:8000/api/health || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
