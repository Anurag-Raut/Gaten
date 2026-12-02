"""Where things live. Everything resolves relative to tools/ocr-eval; heavy assets by env override."""
from __future__ import annotations

import os
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent  # tools/ocr-eval
REPO = HERE.parent.parent
CASES = HERE / "cases"
RUNS = HERE / "runs"

# The primary Gaten checkout holds the gitignored / large inputs.
MAIN_CHECKOUT = Path(os.environ.get("GATEN_MAIN", "/home/Qui/Projects/gaten"))


def _first_existing(*cands: Path) -> Path | None:
    for c in cands:
        if c and c.exists():
            return c
    return None


def ppocr_dir() -> Path | None:
    """Directory holding rec.onnx + dict.txt (override with OCR_EVAL_PPOCR_DIR)."""
    env = os.environ.get("OCR_EVAL_PPOCR_DIR")
    rel = Path("ppocr/src/main/assets/pp-ocr/medium")
    for d in ([Path(env)] if env else []) + [REPO / rel, MAIN_CHECKOUT / rel]:
        if (d / "rec.onnx").is_file() and (d / "dict.txt").is_file():
            return d
    return None


def dict_txt() -> Path | None:
    """dict.txt is small and committed, so the worktree copy is enough for the generator."""
    d = ppocr_dir()
    if d:
        return d / "dict.txt"
    return _first_existing(REPO / "ppocr/src/main/assets/pp-ocr/medium/dict.txt")


def db(name: str) -> Path | None:
    rel = Path("app/src/main/assets/db") / name
    return _first_existing(REPO / rel, MAIN_CHECKOUT / rel)


def app_commit() -> str:
    try:
        sha = subprocess.run(["git", "-C", str(REPO), "rev-parse", "--short=10", "HEAD"],
                             capture_output=True, text=True, check=True).stdout.strip()
        dirty = subprocess.run(["git", "-C", str(REPO), "status", "--porcelain", "--", "app", "ppocr"],
                               capture_output=True, text=True).stdout.strip()
        return sha + ("+dirty" if dirty else "")
    except Exception:
        return "unknown"
