<div align="center">

<img src="docs/readme/banner.png" alt="Gaten — Look up. Save. Study." width="100%">

**Read Japanese anywhere on your Android phone.**<br>
Circle a word on any screen to see its reading and meaning, then save it to Anki in one tap.

[![License: GPL v3+](https://img.shields.io/badge/license-GPL--3.0--or--later-4338ca?style=flat-square)](LICENSE)
[![Android 10+](https://img.shields.io/badge/Android-10%2B-3ddc84?style=flat-square&logo=android&logoColor=white)](#install)
[![Works offline](https://img.shields.io/badge/dictionary-works%20offline-111827?style=flat-square)](#privacy)

</div>

## What it does

You're reading a game, a manga, a website or a video, and you hit a word you can't read.

1. **Trigger Gaten** from the floating button, the Quick Settings tile, or a hardware key.
2. **Tap a line or circle the text** you want to read.
3. **See every word** with its kana reading and English meaning.
4. **Save it to Anki** with one tap, or open its kanji on WaniKani.

You can also search the dictionary directly by kanji, kana or romaji (`neko`, `ねこ`, `猫`).

## Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/readme/shot-home.png" alt="Home screen" width="200"><br><sub><b>Home</b></sub></td>
    <td align="center"><img src="docs/readme/shot-search.png" alt="Dictionary search" width="200"><br><sub><b>Search</b></sub></td>
    <td align="center"><img src="docs/readme/shot-word-details.png" alt="Word details" width="200"><br><sub><b>Word details</b></sub></td>
    <td align="center"><img src="docs/readme/shot-analytics.png" alt="Analytics" width="200"><br><sub><b>Analytics</b></sub></td>
  </tr>
</table>

## Features

- **Look up text on any screen.** Games, videos, manga, browsers, chats.
- **Offline dictionary.** JMdict is built in and handles conjugated words.
- **Anki.** Add words to AnkiDroid with your own deck and card layout, and review your decks in Gaten.
- **WaniKani.** Connect your account to see kanji pages and do your lessons and reviews in Gaten.
- **Progress.** A daily streak, plus Anki and WaniKani stats on one page.
- **Light and dark themes** with an accent colour you choose.

## Install

Gaten runs on **Android 10 or newer**. [AnkiDroid](https://github.com/ankidroid/Anki-Android) is
optional and only needed for flashcards.

Gaten is in testing on Google Play and isn't public yet. To try it now,
[build it from source](#build-from-source). After installing, open
**Settings → Lookup mode** and turn it on so Gaten can read your screen. Dictionary search works
without it. The [guide](docs/GUIDE.md#setup-on-a-phone) has the full setup steps.

## Privacy

The dictionary, text recognition and Anki saving all run on your phone, so they work in airplane
mode. There is no account and no server. Gaten only goes online when you ask it to: for WaniKani
after you connect it, and for the optional OCR model, which Google Play downloads. The [guide](docs/GUIDE.md#privacy) lists every network request.

## Build from source

You need JDK 17+, the Android SDK (`compileSdk 36`), Python 3 and Node.js 22+.

```sh
python3 tools/build_jmdict_db.py     # dictionary
python3 tools/build_examples_db.py   # example sentences
python3 tools/build_rtk_db.py        # kanji keywords
npm install
./gradlew :app:assembleDebug
```

See [Building from source](docs/GUIDE.md#building-from-source) for details.

## Learn more

- [Guide](docs/GUIDE.md): how Gaten works, setup, OCR engines, Anki and WaniKani, privacy
- [Design docs](docs/README.md)

## License

Gaten is licensed under the [GPL-3.0-or-later](LICENSE). It started as a fork of
[CircleToSearch](https://github.com/AKS-Labs/CircleToSearch) by AKS-Labs. Dictionary data is from
[JMdict](https://www.edrdg.org/) (CC BY-SA 4.0). See the [guide](docs/GUIDE.md#credits-and-licences)
and [NOTICE](NOTICE) for every credit.
