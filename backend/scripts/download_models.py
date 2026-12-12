#!/usr/bin/env python
"""
Descarga los modelos al directorio MODELS_DIR (por defecto ./data/models).

    python scripts/download_models.py               # los del MVP
    python scripts/download_models.py codeformer    # uno concreto
    python scripts/download_models.py --all
"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import get_settings  # noqa: E402
from app.pipeline.models import MODELS, ModelRegistry  # noqa: E402

DEFAULT = ["buffalo_l", "inswapper_128", "gfpgan_1.4", "bisenet_resnet_34"]


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("names", nargs="*", help=f"modelos: {', '.join(MODELS)}")
    ap.add_argument("--all", action="store_true")
    args = ap.parse_args()
    names = list(MODELS) if args.all else (args.names or DEFAULT)
    reg = ModelRegistry(get_settings().models_dir, ["CPUExecutionProvider"], auto_download=True)
    for n in names:
        spec = MODELS[n]
        status = "ya estaba" if reg.is_available(n) else "descargando…"
        print(f"· {n:<20} {spec.size_mb:>4} MB  {status}  [{spec.license}]")
        reg.ensure(n)
    print(f"Modelos en {reg.models_dir.resolve()}")


if __name__ == "__main__":
    main()
