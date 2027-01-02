#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the offline Remembering the Kanji (RTK) reference asset used by Gaten.

Downloads one frozen revision of Arthur944/remembering-the-kanji-stories `final.csv`, verifies its
SHA-256, and converts the semicolon-delimited rows into a block-compressed BlockPack file at
`app/src/main/assets/db/rtk.pack`: one record per kanji keyed by the UTF-8 character, carrying four
uint32-length-prefixed UTF-8 strings (keyword, story, primitive, mnemonics JSON).

The `.pack` file is stored uncompressed in the APK (`noCompress += "pack"`) and read directly via
`AssetFileDescriptor` + `FileChannel` with zero copying to `filesDir`.

Two things this script deliberately does not do:

* **No frame numbers.** The source has no RTK frame column; the row order is not the book's order
  (frame 1 is 日 and it is the twelfth row here). Book-edition numbering cannot be derived from this
  dataset, so the app shows none rather than guessing.
* **No normalisation of the prose.** Unicode, emphasis markers (`**bold**`, `_italic_`) and the
  Koohii attribution live in the asset verbatim; the React Native renderer is what interprets
  the emphasis. Only the field's surrounding whitespace is trimmed.

Stdlib only (bisect, csv, hashlib, io, json, os, re, struct, sys, urllib, zlib) — no pip installs.

Usage:
    python3 tools/build_rtk_db.py [path-to-final.csv]

Without an argument the pinned revision is downloaded. A local copy is verified against the same
SHA-256, so a hand-edited CSV cannot silently reach the asset.
"""

import bisect
import csv
import hashlib
import io
import json
import os
import re
import struct
import sys
import urllib.request
import zlib

# ---------------------------------------------------------------------------
# Frozen source
# ---------------------------------------------------------------------------

SOURCE_REPO = "https://github.com/Arthur944/remembering-the-kanji-stories"
#: The revision `final.csv` was read at. Pinned so the asset is reproducible.
SOURCE_COMMIT = "029d0e5bb1a33c436a27aa46dda4cca784b48129"
SOURCE_URL = (
    "https://raw.githubusercontent.com/Arthur944/remembering-the-kanji-stories/"
    f"{SOURCE_COMMIT}/final.csv"
)
#: SHA-256 of that revision's `final.csv`.
SOURCE_SHA256 = "018d54648371a7597eb33ccc4e3ec295ee1730cf4d01d2e6021c76e7a5ff1791"

ASSET_PATH = "app/src/main/assets/db/rtk.pack"
DATA_DOC = "docs/jp-prototype/rtk/DATA.md"

PACK_MAGIC = b"GATENPK\x00"
PACK_FORMAT_VERSION = 1
HEADER_SIZE = 32
#: Stamped in the BlockPack header and checked by `app/build.gradle.kts` before an APK is built.
SCHEMA_VERSION = 2
TARGET_BLOCK_BYTES = 16384

#: The source is semicolon-delimited with no header. Columns, in order:
#: kanji, keyword, Heisig story, Heisig primitive comment, Koohii story 1..5.
COLUMNS = ("kanji", "keyword", "story", "primitive", "koohii1", "koohii2", "koohii3", "koohii4", "koohii5")

#: `N) [[author](profile_url)] D-M-YYYY(score): body`. The leading N is authoritative: nine rows
#: drop a middle story (`半` carries 1, 2, 3, 5), so the cell position alone would misnumber it.
MNEMONIC = re.compile(
    r"^(\d+)\)\s*\[\[([^\]]*)\]\(([^)]*)\)\]\s*([0-9\-]*)\((\d*)\):\s?(.*)$",
    re.DOTALL,
)

#: Rows asserted to exist after the build, with the keyword the asset must carry for them.
KEYWORD_PROBES = (("日", "day"), ("一", "one"), ("鬱", "gloom"))
#: A kanji the dataset does not carry (an astral-plane variant absent from RTK).
MISSING_PROBE = "𠮷"
#: A row that dropped a middle Koohii story: the retained slots must stay what they say they are.
SPARSE_MNEMONIC_PROBE = ("半", (1, 2, 3, 5))

#: What the source actually holds, asserted so a changed upstream CSV fails the build instead of
#: silently producing a different asset.
EXPECTED_ROWS = 2991
EXPECTED_WITH_STORY = 2182
EXPECTED_WITH_PRIMITIVE = 132
EXPECTED_WITH_MNEMONICS = 2991


def download() -> bytes:
    """The pinned `final.csv`, or the local path given on the command line; both are hash-checked."""
    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as handle:
            payload = handle.read()
    else:
        with urllib.request.urlopen(SOURCE_URL, timeout=60) as response:
            payload = response.read()
    actual = hashlib.sha256(payload).hexdigest()
    if actual != SOURCE_SHA256:
        raise SystemExit(
            f"final.csv SHA-256 is {actual}, expected {SOURCE_SHA256}. "
            "The pinned revision changed or the file is corrupt."
        )
    return payload


def parse_mnemonics(cells) -> list:
    """The Koohii stories of one row, parsed and ordered by their own leading number.

    An empty cell is skipped; a cell that does not match the expected shape is kept with its slot
    number and the raw prose, so nothing is silently dropped.
    """
    stories = []
    for slot, cell in enumerate(cells, start=1):
        text = (cell or "").strip()
        if not text:
            continue
        match = MNEMONIC.match(text)
        if match is None:
            stories.append(
                {"index": slot, "author": "", "profileUrl": "", "date": "", "score": 0, "body": text}
            )
            continue
        number, author, profile, date, score, body = match.groups()
        stories.append(
            {
                "index": int(number),
                "author": author,
                "profileUrl": profile,
                "date": date,
                "score": int(score) if score else 0,
                "body": body,
            }
        )
    stories.sort(key=lambda story: story["index"])
    return stories


def read_rows(payload: bytes) -> list:
    """The CSV as one dict per kanji, validated hard enough that a bad row fails the build."""
    text = payload.decode("utf-8-sig")
    rows = []
    for line_number, cells in enumerate(csv.reader(io.StringIO(text), delimiter=";"), start=1):
        if not cells or not "".join(cells).strip():
            continue
        character = cells[0].strip()
        if len(character) != 1:
            raise SystemExit(f"line {line_number}: expected one kanji in column 1, got {character!r}")
        if len(cells) > len(COLUMNS):
            raise SystemExit(f"line {line_number}: {len(cells)} columns, at most {len(COLUMNS)} supported")
        cells = cells + [""] * (len(COLUMNS) - len(cells))
        rows.append(
            {
                "character": character,
                "keyword": cells[1].strip(),
                "story": cells[2].strip(),
                "primitive": cells[3].strip(),
                "mnemonics": parse_mnemonics(cells[4:9]),
            }
        )
    return rows


def pack_row_value(row: dict) -> bytes:
    mnemonics_json = json.dumps(row["mnemonics"], ensure_ascii=False, separators=(",", ":"))
    parts = (row["keyword"], row["story"], row["primitive"], mnemonics_json)
    out = bytearray()
    for text in parts:
        encoded = text.encode("utf-8")
        out.extend(struct.pack("<I", len(encoded)))
        out.extend(encoded)
    return bytes(out)


def unpack_row_value(raw: bytes) -> tuple:
    pos = 0
    fields = []
    for _ in range(4):
        if pos + 4 > len(raw):
            raise ValueError("truncated RTK field length")
        length = struct.unpack_from("<I", raw, pos)[0]
        pos += 4
        if pos + length > len(raw):
            raise ValueError("truncated RTK field body")
        fields.append(raw[pos : pos + length].decode("utf-8"))
        pos += length
    if pos != len(raw):
        raise ValueError("trailing bytes in RTK record")
    return tuple(fields)


def write_block_pack(path: str, records: list, schema_version: int, target_block_bytes: int) -> int:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(b"\x00" * HEADER_SIZE)
        index = []
        buf = bytearray()
        first_key = None
        prev_key = None

        def flush():
            nonlocal first_key
            if not buf:
                return
            offset = fh.tell()
            assert offset < (1 << 32), f"block offset exceeds uint32: {offset}"
            comp = zlib.compressobj(9, zlib.DEFLATED, -15)
            compressed = comp.compress(bytes(buf)) + comp.flush()
            fh.write(compressed)
            index.append((offset, first_key))
            buf.clear()
            first_key = None

        for key, value in records:
            assert len(key) <= 0xFFFF, f"key too long: {len(key)}"
            assert len(value) <= 0xFFFFFFFF, f"value too long: {len(value)}"
            if prev_key is not None:
                assert key > prev_key, f"keys must be strictly ascending: {prev_key!r} >= {key!r}"
            prev_key = key
            record = struct.pack("<HI", len(key), len(value)) + key + value
            if buf and len(buf) + len(record) > target_block_bytes:
                flush()
            if not buf:
                first_key = key
            buf.extend(record)

        flush()
        index_offset = fh.tell()
        assert index_offset < (1 << 32), f"indexOffset exceeds uint32: {index_offset}"
        index_bytes = bytearray()
        for offset, fk in index:
            index_bytes.extend(struct.pack("<IH", offset, len(fk)))
            index_bytes.extend(fk)
        fh.write(index_bytes)
        header = struct.pack(
            "<8sIIQII",
            PACK_MAGIC,
            PACK_FORMAT_VERSION,
            schema_version,
            index_offset,
            len(index_bytes),
            len(index),
        )
        fh.seek(0)
        fh.write(header)
        return len(index)


class BlockPackReader:
    def __init__(self, path: str, expected_schema_version: int):
        self.fh = open(path, "rb")
        header = self.fh.read(HEADER_SIZE)
        if len(header) != HEADER_SIZE:
            raise ValueError("BlockPack header too short")
        magic, fmt_ver, schema_ver, index_offset, index_len, block_count = struct.unpack(
            "<8sIIQII", header
        )
        if magic != PACK_MAGIC:
            raise ValueError(f"bad magic: {magic!r}")
        if fmt_ver != PACK_FORMAT_VERSION:
            raise ValueError(f"bad format version: {fmt_ver}")
        if schema_ver != expected_schema_version:
            raise ValueError(f"bad schema version: {schema_ver}")
        self.fh.seek(index_offset)
        raw_index = self.fh.read(index_len)
        if len(raw_index) != index_len:
            raise ValueError("truncated index")
        self.offsets = []
        self.first_keys = []
        pos = 0
        for _ in range(block_count):
            offset, key_len = struct.unpack_from("<IH", raw_index, pos)
            pos += 6
            self.offsets.append(offset)
            self.first_keys.append(raw_index[pos : pos + key_len])
            pos += key_len
        if pos != index_len:
            raise ValueError("trailing index bytes")
        self.offsets.append(index_offset)

    def get(self, key: bytes):
        idx = bisect.bisect_right(self.first_keys, key) - 1
        if idx < 0:
            return None
        start = self.offsets[idx]
        end = self.offsets[idx + 1]
        self.fh.seek(start)
        compressed = self.fh.read(end - start)
        block = zlib.decompress(compressed, -15)
        pos = 0
        while pos < len(block):
            key_len, val_len = struct.unpack_from("<HI", block, pos)
            pos += 6
            rec_key = block[pos : pos + key_len]
            pos += key_len
            if rec_key == key:
                return block[pos : pos + val_len]
            if rec_key > key:
                return None
            pos += val_len
        return None

    def close(self):
        self.fh.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


def build(rows: list) -> int:
    """Creates the BlockPack asset at [ASSET_PATH] and returns the number of compressed blocks."""
    sorted_rows = sorted(rows, key=lambda row: row["character"].encode("utf-8"))
    records = [(row["character"].encode("utf-8"), pack_row_value(row)) for row in sorted_rows]
    return write_block_pack(ASSET_PATH, records, SCHEMA_VERSION, TARGET_BLOCK_BYTES)


def verify(path: str, rows: list) -> None:
    """Fails the build unless the produced asset answers every probe the app depends on."""
    with BlockPackReader(path, SCHEMA_VERSION) as reader:
        if len(rows) != EXPECTED_ROWS:
            raise SystemExit(f"asset holds {len(rows)} kanji, expected {EXPECTED_ROWS}")

        unique = {row["character"] for row in rows}
        if len(unique) != EXPECTED_ROWS:
            raise SystemExit(f"asset holds {len(unique)} unique characters, expected {EXPECTED_ROWS}")

        with_story = 0
        with_primitive = 0
        with_mnemonics = 0
        for row in rows:
            raw = reader.get(row["character"].encode("utf-8"))
            if raw is None:
                raise SystemExit(f"row {row['character']!r} missing from BlockPack")
            keyword, story, primitive, mnemonics_json = unpack_row_value(raw)
            if keyword != row["keyword"] or story != row["story"] or primitive != row["primitive"]:
                raise SystemExit(f"row {row['character']!r} did not round-trip")
            if mnemonics_json != json.dumps(row["mnemonics"], ensure_ascii=False, separators=(",", ":")):
                raise SystemExit(f"mnemonics for {row['character']!r} did not round-trip")
            if story:
                with_story += 1
            if primitive:
                with_primitive += 1
            if mnemonics_json != "[]":
                with_mnemonics += 1

        if with_story != EXPECTED_WITH_STORY:
            raise SystemExit(f"{with_story} rows carry a Heisig story, expected {EXPECTED_WITH_STORY}")
        if with_primitive != EXPECTED_WITH_PRIMITIVE:
            raise SystemExit(f"{with_primitive} rows carry a primitive, expected {EXPECTED_WITH_PRIMITIVE}")
        if with_mnemonics != EXPECTED_WITH_MNEMONICS:
            raise SystemExit(f"{with_mnemonics} rows carry a community story, expected {EXPECTED_WITH_MNEMONICS}")

        for character, keyword in KEYWORD_PROBES:
            raw = reader.get(character.encode("utf-8"))
            if raw is None:
                raise SystemExit(f"probe {character!r} missing")
            actual_keyword, _, _, mnemonics_json = unpack_row_value(raw)
            if actual_keyword != keyword:
                raise SystemExit(f"probe {character!r} did not read back as {keyword!r}: {actual_keyword!r}")
            if not json.loads(mnemonics_json):
                raise SystemExit(f"probe {character!r} carries no community story")

        if reader.get(MISSING_PROBE.encode("utf-8")) is not None:
            raise SystemExit(f"probe {MISSING_PROBE!r} unexpectedly exists; the lookup miss path is untested")

        sparse_character, expected_indices = SPARSE_MNEMONIC_PROBE
        sparse_raw = reader.get(sparse_character.encode("utf-8"))
        if sparse_raw is None:
            raise SystemExit(f"sparse-story probe {sparse_character!r} is missing")
        _, _, _, sparse_mnemonics_json = unpack_row_value(sparse_raw)
        indices = tuple(story["index"] for story in json.loads(sparse_mnemonics_json))
        if indices != expected_indices:
            raise SystemExit(
                f"sparse-story probe {sparse_character!r} read as {indices}, expected {expected_indices}"
            )


def write_data_doc(rows: list, size_bytes: int, block_count: int) -> None:
    """The asset's provenance page, regenerated with every build."""
    with_story = sum(1 for row in rows if row["story"])
    with_primitive = sum(1 for row in rows if row["primitive"])
    with_mnemonics = sum(1 for row in rows if row["mnemonics"])
    os.makedirs(os.path.dirname(DATA_DOC), exist_ok=True)
    with open(DATA_DOC, "w", encoding="utf-8") as handle:
        handle.write(
            f"""# Remembering the Kanji asset (DATA)

Generated by `tools/build_rtk_db.py`. Do not edit by hand.

| | |
| --- | --- |
| Source | [{SOURCE_REPO}]({SOURCE_REPO}) |
| File | `final.csv` at commit [`{SOURCE_COMMIT}`]({SOURCE_REPO}/commit/{SOURCE_COMMIT}) |
| SHA-256 | `{SOURCE_SHA256}` |
| Asset | `{ASSET_PATH}` (`db/rtk.pack` inside the APK, stored uncompressed) |
| Format / Schema | BlockPack v{PACK_FORMAT_VERSION}, schema v{SCHEMA_VERSION} |
| Asset size | {size_bytes:,} bytes ({block_count:,} compressed blocks) |
| Kanji | {len(rows):,} unique |
| With a Heisig story | {with_story:,} |
| With a Heisig primitive comment | {with_primitive:,} |
| With at least one Koohii story | {with_mnemonics:,} |

## What is stored

One BlockPack record per Unicode kanji character, keyed by the UTF-8 character bytes. The value
contains four uint32-length-prefixed (little-endian) UTF-8 strings:

| Field | Content |
| --- | --- |
| `keyword` | The RTK English keyword |
| `story` | The Heisig story or mnemonic hint, emphasis markers intact |
| `primitive` | The Heisig primitive comment, when the edition carries one |
| `mnemonics` | JSON array of `{{index, author, profileUrl, date, score, body}}` |

The asset is read directly from the APK via `AssetFileDescriptor` + `FileChannel` with zero copying
to `filesDir`.

## Decisions

* **No frame numbers.** The source has no frame column, and row order is not the book's order
  (frame 1, 日, is the twelfth row). Showing a frame would mean guessing, so none is stored.
* **The leading `N)` of a Koohii cell is authoritative.** Nine rows drop a middle story; parsing by
  cell position would renumber them. The importer sorts by the number the story itself carries.
* **Prose is not normalised.** Unicode, `**bold**`/`_italic_` emphasis and the Koohii attribution
  are stored verbatim; the React Native renderer interprets the emphasis. The Heisig primitive
  comment's leading `* ` list marker is the one piece of presentation the renderer drops.
* **Missing data stays missing.** Empty story, primitive or mnemonic columns are stored as empty and
  the app hides those sections; nothing is synthesised.

## Redistribution checkpoint (release blocker)

This asset repackages third-party prose: Heisig's *Remembering the Kanji* text and
Kanji Koohii community stories. The source repository's public availability does **not** by itself
grant redistribution rights. Before publishing a store release that bundles `rtk.pack`, the
project must confirm it may redistribute this text (or ship the feature without the bundled data).
The asset is generated at build time and is gitignored, never committed.
"""
        )


def main() -> None:
    payload = download()
    rows = read_rows(payload)
    block_count = build(rows)
    verify(ASSET_PATH, rows)
    size_bytes = os.path.getsize(ASSET_PATH)
    write_data_doc(rows, size_bytes, block_count)
    print(
        f"Wrote {ASSET_PATH}: {len(rows)} kanji, {size_bytes:,} bytes, "
        f"{block_count:,} blocks, schema {SCHEMA_VERSION}, source commit {SOURCE_COMMIT[:12]}"
    )


if __name__ == "__main__":
    main()
