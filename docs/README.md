# docs

## Current

- [Gaten guide](GUIDE.md) — Reference for the lookup pipeline, setup, recognition engines, WaniKani, Anki, project layout, privacy, and credits.
- [Gaten / Ink — Design Language](Gaten_Ink_Design_Language_v1.md) — Current design authority for Home, the study hubs, review and lessons, Analytics, Settings, screen lookup, and shared tokens. The filename keeps `v1` for stable links.
- [Text recognition engines](ocr-engines.md) — Reference for the bundled ML Kit recognizer and the optional PP-OCRv6 Medium recognizer, including upstream sources, SHA-256 digests, preprocessing, limits, the Play fast-follow asset pack, and fallback behavior.

## Retained build and code references

- `jp-prototype/` — Keeps `REPORT.md` (cited in `app/src/main/java/com/gaten/app/ocr/OcrRepair.kt`), `dictionary/DATA.md`, `dictionary/EXAMPLES.md`, and `rtk/DATA.md` (read and written by `tools/build_*_db.py`). Do not remove these files.
- `pr-evidence/tab-heading-typography/build-glyphs.py` — Generates `src/rn/ui/tabHeadingGlyphs.ts` and is cited in `NOTICE`. Do not remove this file.
