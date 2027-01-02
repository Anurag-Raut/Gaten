#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the offline kanji breakdown and readings asset used by Gaten.

Downloads two frozen upstream releases, verifies their SHA-256 checksums, and combines them into
`app/src/main/assets/db/kanji.sqlite`:

* **KANJIDIC2** (via `scriptin/jmdict-simplified`, CC BY-SA 4.0): English meanings, on'yomi and
  kun'yomi readings for 10,384 kanji.
* **KanjiVG** (tag `r20260714`, CC BY-SA 3.0): immediate component breakdowns (`kvg:element`) for
  kanji, paired with English component names from a small radical-variant table and KANJIDIC2.

The asset is shipped uncompressed on purpose: AGP expands `.gz` assets during asset merge anyway,
so `KanjiRepository` copies `db/kanji.sqlite` verbatim and verifies the SQLite header on open.

Stdlib only (gzip, hashlib, json, os, sqlite3, tarfile, tempfile, unicodedata, urllib, xml).

Usage:
    python3 tools/build_kanji_db.py
"""

import gzip
import hashlib
import json
import os
import sqlite3
import tarfile
import tempfile
import unicodedata
import urllib.request
import xml.etree.ElementTree as ET

# ---------------------------------------------------------------------------
# Frozen sources
# ---------------------------------------------------------------------------

KANJIDIC2_TAG = "3.6.2+20261005200550"
KANJIDIC2_FILENAME = "kanjidic2-en-3.6.2+20261005200550.json.tgz"
KANJIDIC2_URL = (
    "https://github.com/scriptin/jmdict-simplified/releases/download/"
    "3.6.2%2B20261005200550/kanjidic2-en-3.6.2+20261005200550.json.tgz"
)
KANJIDIC2_SHA256 = "f219481a28eec2979b21721181f249a7f21af61e4f1698a24acfd2b34608b5ae"
KANJIDIC2_JSON_MEMBER = "kanjidic2-en-3.6.2.json"

KANJIVG_TAG = "r20260714"
KANJIVG_FILENAME = "kanjivg-20260714.xml.gz"
KANJIVG_URL = (
    "https://github.com/KanjiVG/kanjivg/releases/download/"
    "r20260714/kanjivg-20260714.xml.gz"
)
KANJIVG_SHA256 = "d4a8e5e11533fe6a5d81a158b2c153964322641d2982c90a919461f3c06dca6b"

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSET_PATH = os.path.join(REPO_ROOT, "app", "src", "main", "assets", "db", "kanji.sqlite")
DOWNLOAD_CACHE = os.path.join(tempfile.gettempdir(), "gaten-kanji-build-cache")

#: Stamped as `PRAGMA user_version` and checked by `app/build.gradle.kts` before an APK is built.
SCHEMA_VERSION = 1

KVG_NS = "{http://kanjivg.tagaini.net}"

#: Plain English names for CJK Radicals Supplement variants and common KanjiVG shapes that lack a
#: KANJIDIC2 entry (or carry a non-radical gloss there).
RADICAL_VARIANT_NAMES = {
    "⻌": "road",
    "辶": "road",
    "⻍": "road",
    "⻖": "hill",
    "⻏": "village",
    "阝": "hill",
    "⺕": "snout",
    "⺔": "snout",
    "彑": "snout",
    "⺨": "dog",
    "犭": "dog",
    "⺍": "small",
    "⺌": "small",
    "⻞": "eat",
    "飠": "eat",
    "⺤": "claw",
    "爫": "claw",
    "⺦": "half tree trunk",
    "丬": "half tree trunk",
    "⺮": "bamboo",
    "⺾": "grass",
    "艹": "grass",
    "⺿": "grass",
    "⻀": "grass",
    "亻": "person",
    "氵": "water",
    "扌": "hand",
    "忄": "heart",
    "灬": "fire",
    "刂": "knife",
    "⺉": "knife",
    "彳": "step",
    "礻": "spirit",
    "⺭": "spirit",
    "衤": "clothes",
    "⻂": "clothes",
    "釒": "metal",
    "⻐": "metal",
    "⺡": "water",
    "⺘": "hand",
    "⺖": "heart",
    "⺣": "fire",
    "⺄": "second",
    "⺆": "wide",
    "⺇": "table",
    "⺈": "knife",
    "⺋": "seal",
    "⺐": "lame",
    "⺓": "short thread",
    "⺗": "heart",
    "⺙": "strike",
    "攵": "strike",
    "⺛": "not",
    "⺝": "meat",
    "⺟": "mother",
    "⺪": "bolt of cloth",
    "⺫": "eye",
    "⺬": "spirit",
    "⺳": "net",
    "⺴": "net",
    "⺶": "sheep",
    "⺸": "sheep",
    "⺹": "old",
    "⺼": "meat",
    "⻃": "west",
    "⻇": "eat",
    "⻉": "shell",
    "⻋": "cart",
    "⻕": "hill",
    "⻗": "rain",
    "⻝": "eat",
    "⻤": "ghost",
    "⻥": "fish",
    "⻦": "bird",
    "宀": "roof",
    "广": "canopy",
    "疒": "sickness",
    "虍": "tiger",
    "冖": "cover",
    "冫": "ice",
    "凵": "open box",
    "勹": "wrap",
    "匚": "box",
    "匸": "hiding",
    "卩": "seal",
    "廴": "long stride",
    "廾": "two hands",
    "弋": "shoot",
    "彐": "snout",
    "彡": "bristle",
    "攴": "strike",
    "毋": "do not",
    "癶": "footsteps",
    "罒": "net",
    "耂": "old",
    "𠂉": "person",
    "𠂊": "wrap",
    "𠦝": "morning",
    "龶": "life",
    "マ": "katakana ma",
    "㑒": "all",
    "𡗗": "spring",
    "戋": "small",
    "电": "lightning",
    "兹": "here",
    "夗": "turn over",
    "俞": "agree",
    "夹": "pinch",
    "壴": "drum",
    "菐": "thicket",
    "𦥑": "mortar",
    "劦": "cooperate",
    "龰": "foot",
    "夋": "dawdle",
    "业": "business",
}

#: Probes asserted after building the database so regressions fail loudly.
PROBES = (
    ("語", "word", ("言", "吾")),
    ("蝉", "cicada", ("虫", "単")),
    ("醤", "a kind of miso", ("将", "酉")),
    ("薔", "water pepper", ("艹", "嗇")),
    ("籠", "basket", ("竹", "龍")),
    ("餃", None, ("⻞", "交")),
)


def fetch_verified(url: str, filename: str, expected_sha256: str) -> str:
    """Downloads [url] into [DOWNLOAD_CACHE]/[filename] if missing, and verifies its SHA-256."""
    os.makedirs(DOWNLOAD_CACHE, exist_ok=True)
    path = os.path.join(DOWNLOAD_CACHE, filename)
    if not os.path.isfile(path):
        tmp_path = path + ".part"
        with urllib.request.urlopen(url, timeout=120) as response, open(tmp_path, "wb") as out:
            while True:
                chunk = response.read(65536)
                if not chunk:
                    break
                out.write(chunk)
        os.replace(tmp_path, path)
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while True:
            chunk = handle.read(65536)
            if not chunk:
                break
            digest.update(chunk)
    actual = digest.hexdigest()
    if actual != expected_sha256:
        raise SystemExit(
            f"{filename} SHA-256 is {actual}, expected {expected_sha256}. "
            "Delete the cached file and try again."
        )
    return path


def unique_list(items) -> list:
    seen = set()
    result = []
    for item in items:
        text = (item or "").strip()
        if text and text not in seen:
            seen.add(text)
            result.append(text)
    return result


def load_kanjidic2(archive_path: str) -> dict:
    """Returns `{char: {meanings, onyomi, kunyomi}}` from the frozen `kanjidic2-en` tarball."""
    with tarfile.open(archive_path, "r:gz") as archive:
        member = archive.extractfile(KANJIDIC2_JSON_MEMBER)
        if member is None:
            raise SystemExit(f"Missing {KANJIDIC2_JSON_MEMBER} in {archive_path}")
        payload = json.load(member)

    entries = {}
    for item in payload.get("characters", []):
        literal = (item.get("literal") or "").strip()
        if len(literal) != 1:
            continue
        rm = item.get("readingMeaning") or {}
        meanings = []
        onyomi = []
        kunyomi = []
        for group in rm.get("groups", []):
            for meaning in group.get("meanings", []):
                if meaning.get("lang") == "en":
                    meanings.append(meaning.get("value", ""))
            for reading in group.get("readings", []):
                rtype = reading.get("type")
                value = reading.get("value", "")
                if rtype == "ja_on":
                    onyomi.append(value)
                elif rtype == "ja_kun":
                    kunyomi.append(value)
        entries[literal] = {
            "meanings": unique_list(meanings),
            "onyomi": unique_list(onyomi),
            "kunyomi": unique_list(kunyomi),
        }
    return entries


def immediate_elements(group: ET.Element) -> list:
    """Collects immediate `kvg:element` children, recursing only through unnamed grouping nodes."""
    parts = []
    for child in group:
        if child.tag != "g":
            continue
        element = child.attrib.get(f"{KVG_NS}element")
        if element:
            parts.append(element)
        else:
            parts.extend(immediate_elements(child))
    return parts


def load_kanjivg(xml_gz_path: str) -> dict:
    """Returns `{char: [component_glyph, ...]}` from the frozen KanjiVG XML release."""
    breakdowns = {}
    with gzip.open(xml_gz_path, "rb") as handle:
        for _, elem in ET.iterparse(handle, events=("end",)):
            if elem.tag != "kanji":
                continue
            kanji_id = elem.attrib.get("id", "")
            if "_" in kanji_id:
                hex_part = kanji_id.rsplit("_", 1)[-1]
                try:
                    char = chr(int(hex_part, 16))
                except ValueError:
                    elem.clear()
                    continue
                top_groups = [child for child in elem if child.tag == "g"]
                if top_groups:
                    raw_parts = immediate_elements(top_groups[0])
                    # Keep only single-codepoint Unicode glyphs distinct from the kanji itself.
                    parts = unique_list(
                        part for part in raw_parts if len(part) == 1 and part != char
                    )
                    if parts:
                        breakdowns[char] = parts
            elem.clear()
    return breakdowns


def component_name(glyph: str, kanjidic: dict) -> str:
    """Returns a short English name for component [glyph], or empty string if unknown."""
    if glyph in RADICAL_VARIANT_NAMES:
        return RADICAL_VARIANT_NAMES[glyph]
    entry = kanjidic.get(glyph)
    if entry and entry["meanings"]:
        return entry["meanings"][0]
    normalized = unicodedata.normalize("NFKC", glyph)
    if normalized != glyph:
        if normalized in RADICAL_VARIANT_NAMES:
            return RADICAL_VARIANT_NAMES[normalized]
        norm_entry = kanjidic.get(normalized)
        if norm_entry and norm_entry["meanings"]:
            return norm_entry["meanings"][0]
    return ""


def build(kanjidic: dict, breakdowns: dict) -> sqlite3.Connection:
    os.makedirs(os.path.dirname(ASSET_PATH), exist_ok=True)
    if os.path.exists(ASSET_PATH):
        os.remove(ASSET_PATH)

    all_chars = sorted(set(kanjidic.keys()) | set(breakdowns.keys()))
    database = sqlite3.connect(ASSET_PATH)
    database.executescript(
        """
        PRAGMA user_version = %d;
        CREATE TABLE kanji (
            character  TEXT PRIMARY KEY,
            meanings   TEXT NOT NULL,
            onyomi     TEXT NOT NULL,
            kunyomi    TEXT NOT NULL,
            components TEXT NOT NULL
        );
        CREATE TABLE meta (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
        % SCHEMA_VERSION
    )

    rows = []
    with_components = 0
    for char in all_chars:
        info = kanjidic.get(char)
        meanings = info["meanings"] if info else []
        onyomi = info["onyomi"] if info else []
        kunyomi = info["kunyomi"] if info else []
        raw_parts = breakdowns.get(char, [])
        components = [
            {"glyph": glyph, "name": component_name(glyph, kanjidic)}
            for glyph in raw_parts
        ]
        if components:
            with_components += 1
        rows.append(
            (
                char,
                json.dumps(meanings, ensure_ascii=False, separators=(",", ":")),
                json.dumps(onyomi, ensure_ascii=False, separators=(",", ":")),
                json.dumps(kunyomi, ensure_ascii=False, separators=(",", ":")),
                json.dumps(components, ensure_ascii=False, separators=(",", ":")),
            )
        )

    database.executemany(
        "INSERT INTO kanji (character, meanings, onyomi, kunyomi, components) VALUES (?, ?, ?, ?, ?)",
        rows,
    )
    database.executemany(
        "INSERT INTO meta (key, value) VALUES (?, ?)",
        [
            ("schemaVersion", str(SCHEMA_VERSION)),
            ("kanjidic2Tag", KANJIDIC2_TAG),
            ("kanjidic2Sha256", KANJIDIC2_SHA256),
            ("kanjivgTag", KANJIVG_TAG),
            ("kanjivgSha256", KANJIVG_SHA256),
            ("rows", str(len(rows))),
            ("withComponents", str(with_components)),
        ],
    )
    database.commit()
    return database


def verify(database: sqlite3.Connection) -> None:
    version = database.execute("PRAGMA user_version").fetchone()[0]
    if version != SCHEMA_VERSION:
        raise SystemExit(f"kanji.sqlite schema version is {version}, expected {SCHEMA_VERSION}")

    count = database.execute("SELECT COUNT(*) FROM kanji").fetchone()[0]
    if count < 10000:
        raise SystemExit(f"kanji.sqlite has only {count} rows, expected at least 10000")

    for char, expected_meaning, expected_parts in PROBES:
        row = database.execute(
            "SELECT meanings, components FROM kanji WHERE character = ?", (char,)
        ).fetchone()
        if row is None:
            raise SystemExit(f"probe failed: {char} is missing from kanji.sqlite")
        meanings = json.loads(row[0])
        components = json.loads(row[1])
        glyphs = [item["glyph"] for item in components]
        if expected_meaning is not None and expected_meaning not in meanings:
            raise SystemExit(f"probe failed: {char} meanings {meanings} missing {expected_meaning!r}")
        for part in expected_parts:
            if part not in glyphs:
                raise SystemExit(f"probe failed: {char} components {glyphs} missing {part!r}")


def main() -> None:
    kanjidic_path = fetch_verified(KANJIDIC2_URL, KANJIDIC2_FILENAME, KANJIDIC2_SHA256)
    kanjivg_path = fetch_verified(KANJIVG_URL, KANJIVG_FILENAME, KANJIVG_SHA256)
    kanjidic = load_kanjidic2(kanjidic_path)
    breakdowns = load_kanjivg(kanjivg_path)
    database = build(kanjidic, breakdowns)
    try:
        verify(database)
        rows = database.execute("SELECT COUNT(*) FROM kanji").fetchone()[0]
        with_comp = database.execute("SELECT COUNT(*) FROM kanji WHERE components <> '[]'").fetchone()[0]
    finally:
        database.close()
    size_kb = os.path.getsize(ASSET_PATH) / 1024.0
    print(f"Built {ASSET_PATH}: {rows} kanji ({with_comp} with breakdowns), {size_kb:.1f} KiB")


if __name__ == "__main__":
    main()
