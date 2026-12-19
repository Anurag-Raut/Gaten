# ocr-eval: score OCR models on Japanese screen images

The tool keeps every run in `runs/*.jsonl`. The folder becomes a database that ranks models overall and per tag. Scoring runs when the report is built, so you can change scoring rules and re-score old runs.

```
tools/ocr-eval/
  cases/<case-id>/image.(png|jpg) + case.json   one folder per case
  ocr_eval/                                     the package (python -m ocr_eval ...)
    adapters/                                   one small file per model
    generate.py  score.py  report.py  runner.py  phone.py
  runs/<UTC>__<model>__<version>.jsonl          every run: header (app commit, case-set hash) + raw predictions
  phone_run.sh                                  ML Kit on the phone (install + instrument + pull + score + report)
  ../../app/src/androidTest/.../OcrEvalTest.kt  the instrumented ML Kit runner
```

## Set up once

```
cd tools/ocr-eval
python3 -m venv .venv && .venv/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv/bin/pip install -r requirements.txt
```

The repository ignores `.venv`. The first manga-ocr run downloads its Hugging Face model (about 450 MB) to `~/.cache/huggingface`. PP-OCR needs `rec.onnx` and `dict.txt`. The tool reads the worktree copy when it exists. If it does not exist, the tool reads `$GATEN_MAIN` (default `/home/Qui/Projects/gaten`). You can also set `OCR_EVAL_PPOCR_DIR` to a folder. The tool uses Tesseract when the `tesseract` binary and the `jpn` trained data are installed. If they are not installed, the tool skips Tesseract and shows a note. Run all commands below from `tools/ocr-eval`.

## Run

```
.venv/bin/python -m ocr_eval run --models ppocr_v6_medium,manga_ocr,tesseract_jpn   # host models
tools/ocr-eval/phone_run.sh                                                         # ML Kit on the phone
.venv/bin/python -m ocr_eval report                                                 # scoreboard
```

Useful flags: `--tags rare-kanji`, `--limit 20`, `--modes line` (line crops only) or `full`, and `--cases DIR` (for example, a larger local set). The `python -m ocr_eval list` command prints the case count and the case-set hash.

**Modes.** In `line` mode, the tool crops the image by the ground-truth box and pads it by 10% of its height, like the app's `LineCrop`. The model reads that crop. In `full` mode, the model gets the whole image and finds the lines itself (tesseract, ML Kit). The tool assigns each predicted line to the truth line that it overlaps most. PP-OCR and manga-ocr are recognizers only, so they run in `line` mode.

### Run on a phone

`phone_run.sh` installs the app with `./gradlew :app:installDebug :app:installDebugAndroidTest`, pushes the cases to `/sdcard/Android/data/com.gaten/files/ocr_eval`, and runs `adb shell am instrument -w -e class com.gaten.app.ocr.OcrEvalTest`. It pulls `results.json`, imports the results as an `mlkit` run, and prints the scoreboard. Set `ADB_SERIAL` to select a device (default `ZA222WGJPP`). The script never uses `connectedAndroidTest`, because that command uninstalls the app and wipes its data. The script never calls `adb uninstall` or `pm clear`. The instrumented test is skipped when no manifest was pushed, so a normal instrumented run ignores it.

## Add a case

Create `cases/<id>/image.png` (or `.jpg`) and `case.json`:

```json
{"id": "my-case", "tags": ["real", "screenshot", "dark-mode", "rare-kanji"],
 "source": "where it came from", "notes": "anything useful",
 "lines": [
  {"text": "子供の頃から躾けられてないと", "box": [167, 323, 1150, 382], "hard": ["躾"],
   "targets": [{"start": 6, "end": 11, "surface": "躾けられて", "headword": "躾ける"}]}
 ]}
```

- `lines[].text` is the correct text. `box` is `[x0,y0,x1,y1]` in image pixels. The box is required for `line` mode and for assigning full-image output. Without a box, the whole image is one line.
- `hard` lists kanji in that line that count toward the rare-kanji hit rate. Each occurrence must be read correctly.
- `targets` gives a `[start,end)` character span in the line. A hit occurs when the recognized span equals `surface`, so the dictionary resolves `headword`.
- Tags drive the per-tag breakdowns. Use `rare-kanji`, `kokuji`, `dark-mode`, `light-mode`, `screenshot`, `synthetic`, `youtube`, `real`, `dim`, `jpeg`, `scaled`, `sans`, `serif`, and others.
- Do not bump a version. The case-set hash changes automatically, and the report flags runs made on an older set.

### The synthetic set

`python -m ocr_eval.generate` rewrites only `syn-*` folders in `cases/`. It is deterministic from `--seed`. The lines are Tanaka sentences and JMdict words rendered with the Noto Sans/Serif CJK JP and Source Han Serif JP fonts. The set includes dark and light themes, dim gray text, slight scaling, and JPEG. Every JMdict kanji that is missing from PP-OCR's `dict.txt` (plus 躾呟凧燵鯵縺鬱薔齟麒顰) and that an installed font can draw gets at least one line. For a larger local set, run `python -m ocr_eval.generate --scale large --out cases_large` (gitignored), then `run --cases cases_large`. The generator reads `examples.sqlite` and `jmdict.sqlite` from the worktree or from `$GATEN_MAIN`.

## Add a model

Create `ocr_eval/adapters/<name>.py` with a class that extends `Adapter` from `adapters/base.py`. Provide `name`, `modes`, `available()` (return a skip reason or `None`), `version()`, `load()`, `recognize_line(PIL image) -> str`, and optionally `detect_full(image) -> [FullLine]` and `can_output(ch)`. `can_output(ch)` returns `False` when the character is structurally outside the model's vocabulary. Register the adapter in `adapters/__init__.py`, then run `python -m ocr_eval run --models <name>`.

## Read the scoreboard

- **mean CER**: per-line edit distance divided by truth length, averaged. Micro CER weights by length. Lower is better.
- **exact line**: share of lines read perfectly. The metric ignores whitespace and folds `...` to `…`.
- **rare-kanji hit**: of the `hard` characters, how many were read correctly in place.
- **target word**: share of `targets` whose span was read exactly right.
- **lines detected**: full-image mode only: predicted lines divided by truth lines.
- **Per tag**: the same metrics per category. **Hard characters** lists which kanji each model misses, what it reads instead, and which characters a model cannot output at all because they are not in its vocabulary. PP-OCRv6's missing 躾 appears there even when nothing else is wrong.
- **Per-line diff**: every line that some model got wrong, with each model's reading (`✓` = exact).
- The Markdown goes to stdout. The HTML (all diff rows) goes to `~/.cache/ocr-eval/report.html`, outside the repository.

## Caveats

- The PP host adapter matches `PpOcrEngine.kt` (BGR, height 48, width clamp 320..1280, mean/std 0.5, CTC greedy). Only the bilinear resampler differs from Android's, so a few readings may differ from the phone.
- Host timings (ms/line) are CPU/laptop numbers. The `mlkit` row is the phone. Do not compare them as speed.
- The scoreboard uses the latest run per `model@version`. Older runs stay in `runs/` and in the History table.
