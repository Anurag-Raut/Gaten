"""Adapter registry. Add a model: write adapters/<name>.py and list the class here."""
from __future__ import annotations

from .base import Adapter, FullLine  # noqa: F401
from .manga_ocr import MangaOcr
from .mlkit import MlKit
from .ppocr_v6_medium import PpOcrV6Medium
from .tesseract_jpn import TesseractJpn

REGISTRY: dict[str, type[Adapter]] = {c.name: c for c in (PpOcrV6Medium, MangaOcr, TesseractJpn, MlKit)}
