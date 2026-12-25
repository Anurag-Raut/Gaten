<div align="center">

<img src="docs/readme/banner.png" alt="Gaten — Look up. Save. Study." width="100%">

**Read Japanese anywhere on your Android phone.**<br>
Tap or circle text on any screen to see readings and meanings. Turn on Live captions for any video. Save words to Anki in one tap.

<a href="https://play.google.com/store/apps/details?id=com.gaten"><img src="https://play.google.com/intl/en_us/badges/static/images/badges/en_badge_web_generic.png" alt="Get it on Google Play" height="80"></a>
<a href="https://buymeacoffee.com/anuragraut"><img src="https://img.buymeacoffee.com/button-api/?text=Buy%20me%20a%20coffee&emoji=%E2%98%95&slug=anuragraut&button_colour=FFDD00&font_colour=000000&font_family=Lato&outline_colour=000000&coffee_colour=ffffff" alt="Buy me a coffee" height="60"></a>

[![License: GPL v3+](https://img.shields.io/badge/license-GPL--3.0--or--later-4338ca?style=flat-square)](LICENSE)
[![Android 10+](https://img.shields.io/badge/Android-10%2B-3ddc84?style=flat-square&logo=android&logoColor=white)](#install)
[![Works offline](https://img.shields.io/badge/dictionary-works%20offline-111827?style=flat-square)](#privacy)

</div>

## See it in action

<p align="center">
  <a href="https://play.google.com/store/apps/details?id=com.gaten"><img src="docs/readme/demo.webp" alt="Gaten demo: circle a word in a manga and in a video to look it up and save it to Anki, Gemini live captions with tap-to-look-up, and Anki and WaniKani reviews on Home" width="720"></a>
</p>

<p align="center"><sub>Lookup on a manga page and on a video · Live captions · Anki review and WaniKani on Home</sub></p>

## What Gaten does

When you see an unknown Japanese word in a game, manga, website, or video:

1. Start a lookup with the floating button, the Quick Settings tile, or any mapped button.
2. Tap a line or circle the text that you want to read.
3. Read each word with its kana reading and English meaning.
4. Tap **Add to Anki** to save the word, or tap a kanji to open its kanji page.

If a video has no subtitles, turn on **Live captions**. Gaten turns spoken audio from any app into Japanese text. Tap any word in a caption to look it up.

You can also search the offline dictionary by kanji, kana, or romaji (`猫`, `ねこ`, `neko`).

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

- **Screen lookup:** Read Japanese in games, videos, manga, browsers, and chats. Videos pause during a lookup.
- **Live captions:** Show Japanese captions for audio in any app. Use the Android speech recognizer or Gemini with your own API key. Tap any word to look it up.
- **Offline dictionary:** Search a bundled Japanese-English dictionary (JMdict) with deinflection support.
- **Anki flashcards:** Export words to AnkiDroid with your deck and card layout. Review AnkiDroid decks inside Gaten.
- **Optional WaniKani integration:** Connect your WaniKani account to view kanji pages and complete lessons and reviews inside Gaten.
- **Progress:** View your daily streak, Anki stats, and WaniKani stats on the Analytics screen.
- **Themes:** Switch between light and dark themes and pick an accent color.

## Install

Gaten requires **Android 10 or newer**. [AnkiDroid](https://github.com/ankidroid/Anki-Android) is optional and is only required for flashcards.

1. Install Gaten from [Google Play](https://play.google.com/store/apps/details?id=com.gaten), or [build from source](#build-from-source).
2. Open **Settings → Lookup mode** and turn it on so Gaten can read your screen.
3. Use dictionary search at any time without Lookup mode.

See the [setup guide](docs/GUIDE.md#setup-on-a-phone) for complete steps, including how to map any button to start a lookup.

## Privacy

Dictionary lookup, text recognition, and Anki export run on your phone and work offline. Screenshots stay in memory and do not leave your device. Gaten has no user account and no backend server.

Gaten connects to the network only in these cases:

- You connect WaniKani.
- You use Gemini Live captions (audio goes to Google with your own API key).
- Google Play downloads the optional PP-OCRv6 Medium text recognition model.

Standard Live captions use the Android speech recognizer. It runs offline when the Japanese language pack is installed. Otherwise, the default recognizer may use its provider's servers. See the [privacy guide](docs/GUIDE.md#privacy) for every network request.

## Build from source

Requirements: JDK 17+, Android SDK (`compileSdk 36`), Python 3, and Node.js 22+.

1. Generate the bundled databases.
2. Install JavaScript dependencies.
3. Build the debug APK.

```sh
python3 tools/build_jmdict_db.py
python3 tools/build_examples_db.py
python3 tools/build_rtk_db.py
npm install
./gradlew :app:assembleDebug
```

See [Building from source](docs/GUIDE.md#building-from-source) for full details.

## Learn more

- [Guide](docs/GUIDE.md): Setup, lookup pipeline, text recognition, Anki, WaniKani, and privacy.
- [Design docs](docs/README.md): Design language and maintained documentation index.

## Support Gaten

Gaten is free and has no ads. If Gaten helps you, you can support its development:

- [Buy Me a Coffee](https://buymeacoffee.com/anuragraut)
- [Leave a review on Google Play](https://play.google.com/store/apps/details?id=com.gaten)

## Disclaimer

Gaten is an independent, unofficial app. Gaten is not affiliated with or endorsed by WaniKani, Tofugu, Anki, or AnkiDroid. Their names describe compatibility only.

## License

Gaten is licensed under [GPL-3.0-or-later](LICENSE). It started as a fork of [CircleToSearch](https://github.com/AKS-Labs/CircleToSearch) by AKS-Labs. Dictionary data comes from [JMdict](https://www.edrdg.org/) (CC BY-SA 4.0). See [credits](docs/GUIDE.md#credits-and-licenses) and [NOTICE](NOTICE) for full attributions.
