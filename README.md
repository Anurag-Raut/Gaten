<div align="center">

<img src="docs/readme/banner.png" alt="Gaten — Look up. Save. Study." width="100%">

**Read Japanese anywhere on your Android phone.**<br>
Tap or circle text on any screen to see readings and meanings, then save words to Anki in one tap.

<a href="https://play.google.com/store/apps/details?id=com.gaten"><img src="https://play.google.com/intl/en_us/badges/static/images/badges/en_badge_web_generic.png" alt="Get it on Google Play" height="80"></a>

[![License: GPL v3+](https://img.shields.io/badge/license-GPL--3.0--or--later-4338ca?style=flat-square)](LICENSE)
[![Android 10+](https://img.shields.io/badge/Android-10%2B-3ddc84?style=flat-square&logo=android&logoColor=white)](#install)
[![Works offline](https://img.shields.io/badge/dictionary-works%20offline-111827?style=flat-square)](#privacy)

</div>

## What it does

When you hit an unfamiliar Japanese word in a game, manga, website, or video:

1. **Start a lookup** from the floating button, the Quick Settings tile, or a hardware key.
2. **Tap a line or circle the text** you want to read.
3. **See each word** with its kana reading and English meaning.
4. **Save it to Anki** in one tap, or tap a kanji for its study page.

You can also search the offline dictionary directly by kanji, kana, or romaji (`猫`, `ねこ`, `neko`).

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

- **On-screen lookup.** Read Japanese in games, videos, manga, browsers, and chats.
- **Offline dictionary.** Built-in Japanese-English dictionary (JMdict) that handles conjugated words.
- **Anki flashcards.** Save words to AnkiDroid with your own deck and card layout, and review decks inside Gaten.
- **WaniKani (optional).** Connect your account to view kanji pages and do lessons and reviews inside Gaten.
- **Progress.** Daily streak plus Anki and WaniKani stats on one page.
- **Light and dark themes.** Pick your own accent color.

## Install

Requires **Android 10 or newer**. [AnkiDroid](https://github.com/ankidroid/Anki-Android) is
optional and only needed for flashcards.

Get Gaten on [Google Play](https://play.google.com/store/apps/details?id=com.gaten), or
[build it from source](#build-from-source). After installing, turn on **Settings → Lookup mode**
so Gaten can read your screen (dictionary search works without it). See the
[setup guide](docs/GUIDE.md#setup-on-a-phone) for full steps.

## Privacy

Dictionary lookup, text recognition, and Anki saving run on your phone and work offline.
Screenshots stay in memory and never leave your device. There is no account and no server. Gaten
only goes online when you connect WaniKani, or when Google Play downloads the optional text
recognition model. See the [privacy guide](docs/GUIDE.md#privacy) for every network request.

## Build from source

Requires JDK 17+, Android SDK (`compileSdk 36`), Python 3, and Node.js 22+. Generate the bundled
databases, install dependencies, and build the debug APK:

```sh
python3 tools/build_jmdict_db.py
python3 tools/build_examples_db.py
python3 tools/build_rtk_db.py
npm install
./gradlew :app:assembleDebug
```

See [Building from source](docs/GUIDE.md#building-from-source) for details.

## Learn more

- [Guide](docs/GUIDE.md) — setup, how lookups work, text recognition, Anki, WaniKani, and privacy
- [Design docs](docs/README.md) — design language and architecture notes

## License

Licensed under [GPL-3.0-or-later](LICENSE). Started as a fork of
[CircleToSearch](https://github.com/AKS-Labs/CircleToSearch) by AKS-Labs. Dictionary data is from
[JMdict](https://www.edrdg.org/) (CC BY-SA 4.0). See
[credits](docs/GUIDE.md#credits-and-licences) and [NOTICE](NOTICE) for full attributions.
