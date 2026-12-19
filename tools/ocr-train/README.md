# ocr-train: extend PP-OCRv6 Medium recognition with missing Japanese kanji (phase 0 spike)

This is a feasibility spike. It is not a quality result and is not connected to the app. The repository does not commit datasets, checkpoints, or models. All of them stay outside the repository under `~/gaten-ocr-train`, not under `/tmp` because `/tmp` uses tmpfs.

## Findings

**Trainable weights exist.** `PaddlePaddle/PP-OCRv6_medium_rec_safetensors` @ `024cad6a831de75c2c3c26e711ba8c4a82ccd24b` (Apache-2.0) provides a `model.safetensors` file (76,741,720 B) and `config.json` with `head_out_channels: 18710`. `transformers>=5.25` loads the weights as `PPOCRV6SmallRecForTextRecognition`. The network is CTC-only. Its backbone is `model.*`, with an SVTR encoder and a `head.head` Linear 192→18710. Its output matches the app's ONNX output to 2.3e-5 (maximum absolute difference, probabilities). PaddlePaddle also publishes an official training checkpoint at `https://paddle-model-ecology.bj.bcebos.com/paddlex/official_pretrained_model/PP-OCRv6_medium_rec_pretrained.pdparams` (232,651,336 B, includes the NRTR auxiliary head; this spike does not load it because it is a pickle file). The training config is `PaddleOCR@dab3fe35379033fdcb2d0e9572fac0b36c9a9ebf: configs/rec/PP-OCRv6/PP-OCRv6_medium_rec.yml` (MultiHead CTC+NRTR, `character_dict_path: ppocrv6_dict.txt`, `use_space_char: true`, Adam lr 5e-4 cosine, `MultiScaleDataSet` 48x320, `RecConAug`/`RecAug`).

**Recommended path: (b′) PyTorch from the safetensors weights.** This path needs no onnx2torch and no Paddle. The weights load natively. Torch 2.11+cu128 runs sm_120 out of the box. The ONNX re-export keeps the exact input/output contract. The NRTR auxiliary head is not needed because the app uses CTC only. Path (a), Paddle, is possible: `paddlepaddle-gpu` 3.4.0 cu129/cu130 cp312 wheels exist on paddlepaddle.org.cn. Blackwell support was not verified for path (a). Path (a) also adds a second framework and a pickle checkpoint, and it gives no benefit for a CTC-only fine-tune. This spike did not try onnx2torch because it is unnecessary.

## What the smoke test does

1. `01_missing_kanji.py` finds kanji in JMdict and Tanaka that are absent from `dict.txt`: 279 total (65 in common words). `02_extend_dict.py` keeps the **249 BMP CJK characters (U+3400..U+9FFF)**, which is the brief's number. The other 30 are astral or compatibility forms.
2. `exthead.py` changes the classifier from 18710 to 18959 classes. **Layout: 0 blank | 1..18708 dict | 18709..18957 NEW | 18958 space.** The app builds its vocabulary as `blank + dict.txt lines + " "`, so the new symbols must be appended to `dict.txt`. The old space row moves from class 18709 to 18958. `ExtHead.full_weight_bias` does this. The code copies old rows exactly. New rows use the mean of dictionary rows plus noise. The new bias is the minimum old bias minus 1, so new classes cannot steal probability before training.
3. `synth.py` is an on-the-fly line renderer. It uses all `fc-list :lang=ja` faces: 21 faces of Noto Sans/Serif CJK JP and Source Han Serif JP. It adds colors, dark mode, downscaling, blur, and noise. The text is Tanaka sentence windows (1/20 held out by id) and JMdict kanji terms that contain a new kanji, bare or in context. Tanaka contains only 4 of the 249 kanji, so JMdict words are the only text source for the rest.
4. `03_train.py` freezes the backbone. The trainable parts are the new head rows (lr 3e-3) and the SVTR encoder (lr 1e-4). Old head rows stay frozen. The loss is CTC (blank 0, bf16 autocast, T = W/8) plus KL distillation from the frozen original model on general lines (old classes only). The script saves a transformers directory with config, safetensors, and `dict.txt`.
5. `04_export_onnx.py` maps input `x` float32 [N,3,48,W] to output `fetch_name_0` float32 [N,T,18959] (softmax, like the original), with dynamic N/W/T.
6. `05_eval_ort.py` uses onnxruntime with `ocrlib.preprocess` and `ctc_decode`. It is a literal port of `PpOcrEngine.kt`: bilinear resize to 48 x ceil(48w/h) clamped to 320..1280, planar BGR, px*2/255-1, zero right padding, greedy CTC, drop 0, collapse repeats. Caveat: PIL bilinear and Android `createScaledBitmap` are not identical bit for bit.

To reproduce (about 5 minutes including environment install; needs the main checkout's generated `jmdict.sqlite` and `examples.sqlite`):

```
cd tools/ocr-train && GATEN=~/Projects/gaten W=~/gaten-ocr-train ./run_smoke.sh
```

Scripts that read downloaded or untrusted data and need no local imports run under `python -I`. The other scripts import siblings (`ocrlib`, `synth`, `exthead`), so they run without `-I`.

## Smoke results (RTX 5070 Ti, torch 2.11.0+cu128, 800 steps, batch 32, 61 s, GPU 96–99 % util, peak torch alloc 2.3 GB)

Loss (CTC): step 1 **1.578** → step 160 0.032 → step 800 **0.004**. Held-out synthetic evaluation with app preprocessing on ORT CPU:

| set (n) | original (18710 cls) | fine-tuned (18959 cls) | head-only ablation (encoder frozen) |
| --- | --- | --- | --- |
| general Tanaka val lines (300) CER | 0.10 % | **0.00 %** | 0.10 % |
| rare: random dict symbols (400) CER | 21.47 % | 24.00 % | 24.44 % |
| new-kanji lines (498) CER | 15.58 % | **0.32 %** | 1.92 % |
| new-kanji recall (target kanji in output) | 0 / 498 | **494 / 498**, 249/249 kanji hit | 498 / 498 |

`躾です` → before `りです`, after `躾です`. `…追っていた凧ないこ`: before drops 凧, after correct. `鯵`: before `鰺`, after `鯵`.
Exported graph: input `x` `['N',3,48,'W']` float32, output `fetch_name_0` `['N','T',18959]` float32 (original: `…,18710`). ONNX and torch differ by at most 4.2e-5. The graph uses IR 8 and opset 17 (original IR 6 and opset 11). ORT Android 1.31 accepts it. The file is 76,757,745 B (+0.2 MB). CPU latency matches the original (12 ms @ W=320, 44 ms @ W=1280, 4 threads).

Honest reading: this is in-distribution, with the same fonts and text sources as training, so 99 % is optimistic. The one real warning is the *rare* set: +2.5 pt CER. The head-only ablation shows that new classes competing with look-alike rare characters cause this (迍→迚, 簑→簔, 潛→濳 …), not encoder drift. The real run must include rare-symbol and non-Japanese replay.

## Estimate for the real run

* Throughput on this computer: 0.09 s/step at batch 32 with the backbone frozen (~350 lines/s, dataloader 12 workers), and 0.14 s/step with the backbone unfrozen (7.7 GB). Rendering is CPU-bound only above ~1000 lines/s.
* Data (rendered on the fly; no stored images): ~150 k new-kanji lines (≥600 per kanji, ≥1000 for the 65 common-word ones, with varied fonts, sizes, and contexts), ~600 k general Japanese lines, and ~150 k replay lines (random dict symbols, Chinese, Latin, digits, kana runs). This gives ~0.9 M lines/epoch, and ~4 epochs = 3.6 M samples, or **~3–4 GPU-hours**. With two or three reruns or ablations, budget **8–12 GPU-hours**. Run stage A (head and encoder, backbone frozen), then optionally stage B (unfreeze the backbone, lr 2e-5).
* Regression guards: keep old rows frozen or use ≤1e-5 lr. Use KL distillation to the original model on non-new lines and replay lines. Use mixed batches (≈25 % new-kanji lines). Evaluate the original and new models on a fixed held-out set per release: general (Tanaka validation plus a second corpus), rare/Chinese/Latin, real Android screenshots (not available yet), per-new-kanji recall, and new-class false-positive rate on general text. Gate on "general CER not worse than +0.05 pt".
* Better new-row initialization (not done): average the teacher's old-class rows, weighted by its softmax on frames of the new kanji.
* Needed: more fonts (only two families locally; the real target is Android system Noto Sans CJK JP, which we have, plus a few OFL faces: M PLUS, BIZ UD, Zen, Kosugi), held-out fonts for evaluation, a larger text corpus than Tanaka, and a handful of real screenshots with the new kanji.
* Final size: 76.76 MB ONNX (+0.2 MB), `dict.txt` 75,943 B (+996 B), pack +~0.2 MB.

## App-side changes (when shipped)

* `dict.txt`: **append** the 249 lines. The order is the class id. Space stays last automatically (`PpOcrVocabulary`).
* GitHub release assets for `rec.onnx` and `dict.txt`. The dictionary is no longer the upstream PaddleOCR file.
* `ppocr/build.gradle.kts`: new `url`, `sha256`, and `size` for `rec.onnx` and `dict.txt`. The `det.onnx` entry does not change.
* `app/.../ocr/PpOcrModel.kt`: `PackFile` sizes for `rec.onnx` and `dict.txt`, and update the KDoc from 18710 to 18959. `PpOcrEngine.kt` changes its comment only, because its graph check compares output classes with `vocab.size`, which already matches. `PpOcrTest.kt` hard-codes 18710 and needs an update.
* `docs/ocr-engines.md` (pinned sources, graph contract: 18959 = blank + 18,957 symbols + space) and `NOTICE` (modified-work notice per Apache-2.0 §4(b)).
* Logits per step grow 1.3 % (18959 vs 18710). Latency does not change.

## Licenses

* PP-OCRv6 weights and PaddleOCR: Apache-2.0 (HF model cards `license:apache-2.0`; PaddleOCR repository Apache-2.0 per GitHub). A fine-tuned derivative may be redistributed with the license, attribution, and a statement of changes.
* Fonts: Noto Sans/Serif CJK (`noto-fonts-cjk` 20240730-1) and Source Han Serif JP (`adobe-source-han-serif-jp-fonts` 2.003-2) are SIL OFL 1.1. The Arch packages ship their license files. OFL allows use and embedding, rendered images carry no license obligation, and the fonts are never redistributed. Check any additional faces individually, and avoid proprietary Yu, Hiragino, and MS fonts.
* Corpora: the app's own builds of JMdict/JMnedict (EDRDG) and the Tanaka Corpus are listed in `NOTICE` as CC BY-SA 4.0. Training only renders their text into images. Whether weights trained on CC BY-SA text are an "adaptation" is legally unsettled. Practical risk is low because Gaten is GPL-3.0-or-later and already attributes both, but record the use and attribute it in `NOTICE`. This is not legal advice. Public-domain text (Aozora Bunko) is the clean option for the bulk of general lines.

## Risks and unknowns

* The evidence is synthetic only. Real screenshots (anti-aliasing, UI chrome, vertical text, manga fonts) are untested. ML Kit remains the fallback.
* Rare-symbol drift (see above) and look-alike confusions between new kanji and existing variants (鯵/鰺, 欝/鬱, 﨑/崎) are the main accuracy risk.
* The dataset covers only 249 kanji, with about 3 words each for the rarest. JMdict limits context diversity. Heavier font and size variety mitigates glyph overfitting, not word-context overfitting.
* The unfrozen-backbone path was only timed (200 steps), not evaluated. The batch-128 timing was not obtained.
* Export uses opset 17/IR 8. Confirm it on a device with ORT 1.31. This spike did not do that and ran no Android test.
* Paddle (path a) was not installed or run.

## v1 training and release (`run_v1.sh`)

The full v1 pipeline extends the Phase 0 spike with 258 public-domain Aozora Bunko works (`aozora_works_used.tsv`), 29 training and 12 held-out OFL and Apache-2.0 fonts (`fonts_manifest.txt` plus system Noto/Source Han CJK), modern web/chat punctuation and Aozora punctuation-normalization variants (`vlib.py`), stronger KL distillation (`--kl 3.0` on `~isnew` lines, 14,000 steps, batch 64), frozen held-out evaluation suites (`evalv1`), evaluation database and real-screenshot checks, and gate verification (`15_gates.py`).

Set paths with environment variables. Never store data, checkpoints, or models inside the repository:

```bash
cd tools/ocr-train
GATEN=/path/to/gaten W=~/gaten-ocr-train EVALDB=/path/to/ocr-eval REAL_SCREENSHOT=/path/to/comment.jpg RUN=r3 ./run_v1.sh
```

See [RESULTS-v1.md](RESULTS-v1.md) for baseline vs `r1` vs `r3` metrics and contamination notes.
