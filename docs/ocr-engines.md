# Gaten OCR engines

Status: current, documentation only. This document describes the engines that find text lines and turn them into text. It also covers the delivery of the optional engine, the pinned sources, limits, and license. ML Kit is bundled and is the default. PP-OCRv6 Medium, a recognizer plus an optional detector, is the one optional engine. It ships in neither the APK nor the base module. This document records what the upstream files and the build verified. It claims no Android or device verification.

## Summary

ML Kit finds *where* the text is: one box per line and one box per character for hit testing. It is also the recognizer that ships with Gaten. On a fresh install with nothing downloaded, lookups read with ML Kit's own Japanese text recognition. You can choose PP-OCRv6 Medium instead in **Settings → Text recognition**. There is no automatic image classifier.

In that mode (the *Recommended* / `PP_MEDIUM` engine), the PP-OCRv6 Medium detector finds the text lines when the pack carries the detector. Each box is read by the PP-OCRv6 Medium recognizer. Standard mode (`ml_kit`) uses ML Kit for both detection and recognition and never runs the PP detector. If the detector is missing, fails, or finds nothing, ML Kit finds the lines instead. Thus, a pack that carries only `rec.onnx` and `dict.txt` still recognizes text.

| Engine | Role | Delivered how |
| --- | --- | --- |
| ML Kit (Japanese text recognition, `com.google.mlkit:text-recognition-japanese`) | Default detector and recognizer out of the box, and the fallback for the optional engine | Bundled in the app |
| PP-OCRv6 Medium detector (`PP-OCRv6_medium_det`, 62.0 MB) | *Recommended* optional engine's line finder, used when the pack carries it | Google Play on-demand asset pack (`ppocr`); no other install can get it |
| PP-OCRv6 Medium recognizer (`PP-OCRv6_medium_rec`, Gaten fine-tune `ja-v1`, 76.8 MB) | *Recommended* optional engine: ordinary screen and novel text, including 249 Japanese kanji that the upstream dictionary lacks (躾, 凧, 燵, 鯵 …) | Google Play on-demand asset pack (`ppocr`); no other install can get it |

Gaten does not download either engine's weights. Google Play delivers the pack, and the reader's **Download** only asks Play for it. An install that Google Play did not make has no pack to read. This includes a sideloaded APK, an F-Droid build, and an image without Play. Such an install cannot install the optional engine and reads with ML Kit.

## Delivery

PP-OCRv6 Medium has one delivery path: the `ppocr` on-demand asset pack on Google Play. `ocr/PpOcrModel.kt` resolves the files inside the pack. `ocr/PpOcrEngine.kt` opens the ONNX model directly from that directory. Gaten copies nothing out, and there is no second copy to fall back to or reconcile.

**Google Play (on-demand asset pack).** The `:ppocr` module is a `com.android.asset-pack` module with `packName = "ppocr"` and `deliveryType = "on-demand"`. It carries `pp-ocr/medium/rec.onnx`, `pp-ocr/medium/rec.onnx.data`, `pp-ocr/medium/dict.txt`, and the optional `pp-ocr/medium/det.onnx` plus `pp-ocr/medium/det.onnx.data`. Play downloads it only when the reader requests it through **Download** in Settings. Play verifies the transfer itself. `ocr/PpOcrPack.kt` reads the files directly from `AssetPackManager.getPackLocation("ppocr").assetsPath()`.

- A fetch resolution is not completion. Play answers as soon as it has *accepted* the request. Completion occurs when the pack reaches `COMPLETED`. The code registers a state listener before it requests or queries anything. The settings screen's `downloading` list reads Play's live state and the module's own in-flight request. An on-demand download can start before a module attaches and can outlive the app process.
- `WAITING_FOR_WIFI` and `REQUIRES_USER_CONFIRMATION` do not count as *downloading*. Nothing is moving, and a report as downloading would leave the settings screen spinning indefinitely. When Play asks for confirmation, native code raises the dialog (`AssetPackManager.showConfirmationDialog`), so the JS contract has no dialog of its own. Every way the wait can end is terminal: `COMPLETED`, `FAILED`, `CANCELED`, and `WAITING_FOR_WIFI`. The last result is reported as "waiting for Wi-Fi" because Play will not move bytes for that request now. Thus, an explicit download always answers. It does not hang on "Downloading…" until the timeout. A request that Play rejects ends the wait immediately with Play's own reason through the fetch `Task`'s failure listener, because no state update follows a rejected request. Each request arms the watch with a non-terminal state first, so a conflated terminal state from an earlier attempt cannot answer a new request. The settings read that answers JS has a 2 s bound, so a Play service that stops answering leaves the last reported state visible on the screen.
- The recognizer's files come from **one** directory, the pack's directory. The app accepts the split layout (`rec.onnx`, `rec.onnx.data`, `dict.txt`) or the legacy monolithic layout (`rec.onnx`, `dict.txt`) when all pinned sizes match. A `getPackLocation` result alone does not mean "installed", so the app never gives a half-extracted pack to ONNX Runtime. A missing or incomplete pack reads as "not installed". The app checks the detector the same way but separately (`PpOcrModel.detectorFiles` or `PpOcrModel.legacyDetectorFile`). Thus, a pack with an absent or short detector is still "installed" for recognition.

**No other delivery path.** A build that Google Play did not install cannot install the engine. The same applies to a Play install whose pack Play Core cannot serve on the device. `PpOcrModel.download` refuses with a clear message and has no downloader behind it. Gaten keeps no copy of the model, so it writes nothing to app storage and has no second copy to exclude from backup or reconcile. Selecting PP-OCRv6 Medium on such a build reads with ML Kit, exactly as an uninstalled engine on a Play install does.

This is a *delivery* improvement, not an APK-size reduction. The PP weights were already excluded from the app before the pack existed. The ~100 MB base download contains the bundled dictionaries (JMdict/JMnedict, Tanaka Corpus, RTK), ONNX Runtime, React Native with Hermes, and ML Kit. The pack lets a Play install download the recommended engine when the reader asks for it in Settings. It also leaves the base `android.assetPacks` list empty unless the build is a bundle build (`-PplayBundle=true`), so an APK build never sees the pack.

Play's published sizing guidance (from Play's documentation, not verified here): the base module's compressed download may be at most ~500 MB. Each asset pack may be at most 1.5 GB. Post-install asset packs may be ~30 GB cumulatively. Above ~200 MB, a cellular install shows a non-blocking size dialog. The `ppocr` pack is about 139.1 MB staged (about 138.9 MB upstream before page alignment): the 76.9 MB recognizer pair, its 0.08 MB dictionary, and the 62.2 MB detector pair. It is far inside every limit.

### What the build verifies, and what it does not

`ppocr/build.gradle.kts`'s `stagePpOcrAssets` fetches the pinned upstream files at bundle-build time. It checks each upstream download against its exact size and SHA-256 (the hashes below). For `rec.onnx` and `det.onnx`, it then runs `tools/split_onnx_weights.py` to move initializers of 1,024 bytes or more into 4,096-byte-aligned external `.onnx.data` files. The task deletes the temporary monolithic file and checks the exact size and SHA-256 of each split output. This lets ONNX Runtime memory-map the weights from disk while keeping upstream verification unchanged. If the staged files already match their pinned sizes and hashes, the task leaves them alone, so the network is needed once. Because the build checks the hashes, the app trusts the pack's files by size alone.

## Pinned sources

| File | Pinned source | Bytes | SHA-256 |
| --- | --- | --- | --- |
| PP-OCRv6 Medium ONNX (Gaten `ja-v1`) | [Gaten release `ocr-model-ppocrv6-medium-ja-v1`](https://github.com/Anurag-Raut/Gaten/releases/tag/ocr-model-ppocrv6-medium-ja-v1), `rec.onnx` | 76,757,745 | `9ff69cbfa76011081ec8074fc775133e82438a47563f5f052a61b815984b6d48` |
| Dictionary (Gaten `ja-v1`) | [Gaten release `ocr-model-ppocrv6-medium-ja-v1`](https://github.com/Anurag-Raut/Gaten/releases/tag/ocr-model-ppocrv6-medium-ja-v1), `dict.txt` | 75,943 | `8c68d48914fb8feb5197909a24a9b8c0eca010ca64118308d12e5ec557864eeb` |
| PP-OCRv6 Medium detector ONNX | [PaddlePaddle/PP-OCRv6_medium_det_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_det_onnx) @ `61323801669c338b7891481ec7bac61ce31b576a`, `inference.onnx` | 62,032,837 | `eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1` |

Total upstream: 138,866,525 B (about 138.9 MB, recognizer + dictionary + detector). The build stages the detector as `det.onnx`. `ppocr/build.gradle.kts` splits both ONNX files deterministically into the external-data layout below and verifies both pairs before staging:

| Staged file | Bytes | SHA-256 |
| --- | --- | --- |
| `rec.onnx` | 138,214 | `1c5e045d583aa8c25d9f41fb902871b9cec2aa47dbb10e60d3a7234b79f70d33` |
| `rec.onnx.data` | 76,750,080 | `af6a11d4c71abff45bdf2959766833d4c49f30ed0f9fed5b54b9080dc998fcb9` |
| `det.onnx` | 110,048 | `76fc50416079f5f9c16ccc2ef484fe31bb6378571a30144e299a29a22d2505fc` |
| `det.onnx.data` | 62,074,880 | `2299003b479f3a03f73a44afd41cd8737d463da2883c91926a9a653304a6b454` |

Total staged: 139,149,165 B (about 139.1 MB, including `dict.txt` and 4,096-byte page-alignment padding). `ocr/PpOcrModel.kt` carries the file names and exact sizes for both the split layout and the legacy monolithic layout. The two lists must agree. A stale size there would read a half-delivered pack as installed.

### The `ja-v1` recognizer

The recognizer and its dictionary are Gaten's own fine-tune, published as the GitHub release `ocr-model-ppocrv6-medium-ja-v1`. It starts from PaddlePaddle's trainable weights for the same model (`PaddlePaddle/PP-OCRv6_medium_rec_safetensors` @ `024cad6a831de75c2c3c26e711ba8c4a82ccd24b`, which reproduce the upstream `inference.onnx` above). It keeps the upstream dictionary's 18,708 lines unchanged and in order. It appends the 249 BMP kanji that appear in JMdict but not in the dictionary. These are mostly kanji made in Japan and absent from a Chinese-centred character set, such as 躾, 凧, 燵, 鯵, 辷, 椛, 縺, and 呟. The output grows from 18,710 to 18,959 classes, and the space class stays last. The fine-tune used synthetic phone-screen text: public-domain Aozora Bunko lines, JMdict words for the new kanji, and SIL OFL fonts. It used distillation to the original model so old characters keep their behavior. On fonts held out of training, it reads 99.4% of the new kanji and is better than the original on general, dim dark-mode, modern-punctuation, and old rare-character text. The pipeline, gates, and numbers are in `tools/ocr-train/RESULTS-v1.md` and the release's `MODEL_CARD.md`.

## Graph contracts

### Recognizer

| | PP-OCRv6 Medium recognizer |
| --- | --- |
| Input | `x` float32 `[N, 3, 48, W]` (N and W symbolic; the app runs N = 1) |
| Output | `fetch_name_0` float32 `[N, T, 18959]` (upstream: 18710) |
| Sequence | `T` is roughly `W / 8`, exactly `W / 8` at the widths probed (48, 320, 640, …) |
| Classes | 18959 = blank (0) + 18,957 dict symbols (1..18957: the upstream 18,708, then 249 appended kanji) + space (18958) |
| Preprocess | height 48, planar BGR, `(px/255 - 0.5) / 0.5` |
| Decode | CTC greedy: argmax, drop class 0, collapse repeats |
| Mode id | `medium` (`RecognitionMode.PP_MEDIUM`) |

The data comes from the ONNX file itself: ONNX IR 6, opset 11, about 19.1M parameters. `PpOcrEngine` refuses a session whose input, output, or class count does not match this contract. This prevents decoding a mismatched model and dictionary pair into garbage.

### Detector

| | PP-OCRv6 Medium detector (`det.onnx`) |
| --- | --- |
| Input | `x` float32 `[1, 3, H, W]` (H and W dynamic, both multiples of 32) |
| Output | probability map `[1, 1, H, W]` float32 in `[0, 1]` |
| Preprocess | longest side capped at 960, both sides rounded to multiples of 32, planar BGR, `(px/255 - mean) / std` with mean 0.485/0.456/0.406 and std 0.229/0.224/0.225 |
| Post-process | DB: binarize at 0.2, 8-connected components, drop a short side under 3 map px, mean box score ≥ 0.45, unclip 1.4, axis-aligned boxes |
| Used by | `PpOcrDetector`, in Enhanced mode only |

`DbPostProcess` turns the detector's probability map into boxes in pure Kotlin, with no OpenCV on the device. It runs on the same ONNX Runtime CPU FP32 as the recognizer.

## How Gaten uses it

`RecognitionMode` is `ml_kit` (default) or `medium`. The reader makes the choice, and there is no classifier. ML Kit is bundled and always installed, so a fresh install reads with it, and it is the fallback for both steps. In `medium`, `DetectionRouting` runs the PP detector only when both the detector and the recognizer are on disk. It uses the detector's boxes only when the detector returns at least one box. If the detector is missing, fails, or finds nothing, ML Kit finds the lines. Recognition then falls back the same way. If the engine is not installed, fails, or returns blank, placeholder, or no-Japanese text, ML Kit's reading stays in place. For the overlay, this is the screen index's own reading of the line. For a circle or a tap, it is a fresh ML Kit read of the crop, whose rectangle the index may not cover. Because the engine is a recognizer, a recognition fallback occurs only when the engine produces nothing usable. It does not occur when the engine produces confident but wrong text. With `ml_kit` selected, the PP detector never runs, and the ML Kit reading is the answer.

A stored `manga_ocr` or `manga` value from an older build migrates to `medium` instead of the default. Thus, a reader who chose a downloadable engine keeps one. A missing or unknown value becomes `ml_kit`.

Each ONNX engine keeps at most one resident session. `OcrModels` releases the sessions after 90 seconds idle. The code rebuilds a session when the file behind it changes. The key is the path, size, and modification time. Thus, the app picks up a pack update, whose extraction path differs, instead of serving a stale session.

## Limits

### Width

The tensor width is dynamic. `T` is roughly `W / 8`, so width is the character budget. Gaten clamps width into `[320, 1280]` (`PpOcrGeometry`). 320 is PaddleOCR's `RecResizeImg` default, so short lines pad up to it. 1280 is the ceiling (roughly 26 CJK characters before a wider line is squeezed). The upstream reference pipeline instead uses a floor of 16 and a cap of 640, or 2400 for a long strip. The logits tensor `[T, 18959]` float32 drives the cost: about 75,836 bytes per timestep, or up to roughly 12 MB at `T` = 160.

### Vertical text

The recognizer is not natively vertical. If a crop is taller than wide, the code rotates it a quarter turn counter-clockwise before it feeds the crop (`PpOcrGeometry` / `PpOcrPreprocess`). This matches the upstream reference pipeline (`cv2.ROTATE_90_COUNTERCLOCKWISE`). In `ml_kit` mode, ML Kit supplies both detection and recognition, and the PP detector never runs. In `medium` mode, the PP detector finds the lines, or ML Kit does when the detector is absent, fails, or finds nothing. The PP recognizer reads each box.

### Multiline regions

Unsupported: this is a single-text-line recognizer with one crop and one line. The code passes a crop that spans several lines (for example, a circle around a block of text) to the recognizer as one run of text. There is no automatic detection of this and no guaranteed fallback, so it may silently misread or garble the region.

### Android, ONNX Runtime 1.31, CPU FP32

The optional engine runs on the ONNX Runtime Mobile that the app uses (`com.microsoft.onnxruntime:onnxruntime-android:1.31.0`). The bundled ML Kit recognizer runs on ML Kit's own runtime, which the app already includes for detection. Play Core's asset-delivery client (`com.google.android.play:asset-delivery`) ships in every build and is inert where the pack does not exist.

- ABI: the 1.31.0 AAR ships `arm64-v8a`, `armeabi-v7a`, `x86`, and `x86_64`. Gaten packages `arm64-v8a`, `armeabi-v7a`, and `x86_64` (`app/build.gradle.kts` split). Both ONNX models are FP32 and run on every ABI.
- minSdk 29 (Android 10), CPU execution provider. R8-minified builds need `-keep class ai.onnxruntime.** { *; }` (present in `app/proguard-rules.pro`).
- Memory: peak resident RAM was not measured. It exceeds the model file size because ORT holds the weights plus activations, buffers, and the graph's tensors. The logits are up to roughly 12 MB on their own.

## Attribution and license

The optional engine, its dictionary, and its detector are Apache License 2.0. ML Kit is Google's, under the ML Kit terms of service. Play Core's asset-delivery client is Google's, under the Play Core SDK terms.

- ML Kit Japanese text recognition: Google LLC, bundled and used on-device ([ML Kit terms](https://developers.google.com/ml-kit/terms)).
- PP-OCRv6 Medium recognizer: Gaten's fine-tune of PaddlePaddle `PP-OCRv6_medium_rec` (Apache-2.0; a modified work, see `NOTICE` and the release's `MODEL_CARD.md`). Dictionary: PaddlePaddle/PaddleOCR (Apache-2.0) with 249 appended kanji. Detector: PaddlePaddle `PP-OCRv6_medium_det_onnx` (Apache-2.0).
- Play Asset Delivery client: Google LLC, `com.google.android.play:asset-delivery`.

The Apache-2.0 text is bundled at `app/src/main/assets/licenses/PP-OCRv6-Apache-2.0.txt`. The attributions are in `NOTICE` and the README credits. Gaten does not redistribute the weights in its APK or base module, and it never downloads them itself. The pack is a separate Play-delivered module, so only a Google Play install has the files. ML Kit's models are bundled through Google's own dependency, under the ML Kit terms. ONNX Runtime (Microsoft, MIT) is already attributed.

## Verification

The `ja-v1` recognizer was verified separately. The release assets were downloaded back over HTTPS and match the pinned sizes and SHA-256s above. Its gates (contract, size, latency, and every accuracy suite) were re-run on the released file. See `tools/ocr-train/RESULTS-v1.md`. The record below is for the original upstream pin.

Done, on the upstream revision: the pinned files were fetched over HTTPS and hash-verified. They are `rec.onnx` 76,554,979 B `9c09abf0…`, `dict.txt` 74,947 B `b5f2bfe2…`, and `det.onnx` 62,032,837 B `eb13b44b…`. The dictionary holds 18,708 lines, which gives 18,710 output classes once the blank and the trailing space are counted. The recognizer's ONNX graph was read with `onnx` 1.23.2: IR 6, opset `ai.onnx` 11, input `x` `[N, 3, 48, W]` with both dynamic dimensions symbolic, output `fetch_name_0` `[N, …, 18,710]`, 254 initializers totalling 19,115,263 parameters.

Builds: `:app:testDebugUnitTest` (604 tests, 0 failures, 0 errors), `:app:assembleDebug`, `:app:assembleRelease`, and `:app:bundleRelease -PplayBundle=true` all succeeded. Both APK builds ran with `--offline`, so neither needed the pack, its staged assets, or the network. Their outputs carry no recognizer weights. The largest entries of the arm64 release APK are `assets/db/jmdict.sqlite` (109,486,080 B), `assets/db/examples.sqlite` (59,252,736 B), `lib/arm64-v8a/libonnxruntime.so` (34,208,672 B), and `assets/db/rtk.sqlite` (5,988,352 B). The bundle build ran `stagePpOcrAssets`, which fetched and hash-verified the pinned files into the pack. Thus, the pack carries `pp-ocr/medium/rec.onnx` (76,554,979 B), `pp-ocr/medium/dict.txt` (74,947 B), and the optional `pp-ocr/medium/det.onnx` (62,032,837 B). No Manga OCR symbol (`MangaOcr*`, `MANGA_OCR`, `manga_ocr`, `PP_MANGA`) or `fetch_manga` tool remains in the tree. Two survivals are intentional and named in the PR: the gitignore entry and the `ignoreAssetsPattern` that keep a stale `assets/manga-ocr` directory out of the build, and the retired `manga_ocr`/`manga` ids that `RecognitionMode.fromId` migrates to `medium`.

Not done, and not claimed here: no on-device inference timing or accuracy comparison, no measured memory figure, and no device run of the Play delivery path. Play grades asset-pack delivery with its own testing, which this repository does not perform. The `T`-width relation was observed only at multiples of 8. A dynamic-width implementation may not hold to it between them. The authorized release workflow builds and signs the APK and AAB remotely. Nothing here claims that release or Play publishing has succeeded.
