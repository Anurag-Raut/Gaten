#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the on-device example-sentence asset used by Gaten's review answer.

Downloads the Tanaka Corpus (`examples.utf.gz`, the example-sentence file published with JMdict by
the Electronic Dictionary Research and Development Group), verifies its SHA-256, and converts it
into a block-compressed BlockPack file at `app/src/main/assets/db/examples.pack`.

Every source line is a Japanese sentence, its English translation, and a word-level annotation of
the sentence:

    A: 同じことを何回繰り返すの。…	You're wasting your time… #ID=280278_123717
    B: 同じ[01] 事(こと){こと} を 何回 繰り返す の … 説明 は 勘弁~ 為る(する){して} よ[01]

The `B:` line's tokens carry the dictionary form the reader's card is spelled with (the part before
`(`/`[`/`{`, with a trailing `~` dropped) and, in parentheses, the reading. Both are indexed so a
card can be answered from either its expression or its reading. Single-kana tokens are particles and
auxiliaries, so they are left out; that keeps the index to content words without needing a
hand-maintained stop list.

Sentences are sorted shortest-first (`(len(japanese), corpus_id)`) and assigned 0-based `rank`s.
Two sorted groups live in the same BlockPack (flushed separately so blocks never mix):
  - `0x00 || be32(rank)` -> `le16(len(jp_utf8)) || jp_utf8 || en_utf8` (16 KiB raw blocks)
  - `0x01 || term_utf8` -> unsigned LEB128 delta-encoded sorted ranks (8 KiB raw blocks)

The `.pack` file is stored uncompressed in the APK (`noCompress += "pack"`) and read directly via
`AssetFileDescriptor` + `FileChannel` with zero copying to `filesDir`.

Stdlib only (gzip, hashlib, os, re, shutil, struct, sys, tempfile, urllib, zlib) — no pip installs.

Usage:
    python3 tools/build_examples_db.py
"""

import bisect
from collections import defaultdict
import gzip
import hashlib
import os
import re
import shutil
import struct
import sys
import tempfile
import urllib.request
import zlib

# ---------------------------------------------------------------------------
# Frozen source
# ---------------------------------------------------------------------------

SOURCE_URL = "http://ftp.edrdg.org/pub/Nihongo/examples.utf.gz"
ARCHIVE_FILENAME = "examples.utf.gz"
#: SHA-256 of the downloaded corpus, pinned so corruption (or a silent upstream swap) is caught.
#: The corpus is a living file, so an upstream update is a deliberate, reviewable change here.
ARCHIVE_SHA256 = "152289858ce15a831aee7fe946426e0be26791b4795b59991d48f1c681cd5cb8"

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSET_PATH = os.path.join(REPO_ROOT, "app", "src", "main", "assets", "db", "examples.pack")
DATA_MD_PATH = os.path.join(REPO_ROOT, "docs", "jp-prototype", "dictionary", "EXAMPLES.md")
DOWNLOAD_CACHE = os.path.join(tempfile.gettempdir(), "gaten-examples-build-cache")

LICENSE_LINE = (
    "Tanaka Corpus example sentences © Electronic Dictionary Research and Development Group "
    "(EDRDG), CC BY-SA 4.0"
)

PACK_MAGIC = b"GATENPK\x00"
PACK_FORMAT_VERSION = 1
HEADER_SIZE = 32
SCHEMA_VERSION = 2

SENTENCE_BLOCK_BYTES = 16384
POSTING_BLOCK_BYTES = 8192

#: Words a build must be able to answer. The corpus stores the dictionary form while the sentence
#: shows the inflected one (食べる is indexed, 食べたい is displayed), so the probe is that the term
#: has rows at all — an empty index is the failure worth catching.
PROBES = ("勘弁", "猫", "水", "学校", "食べる", "ありがとう")

#: Longest sentence stored. A handful of corpus lines run to hundreds of characters; they are not
#: usable as a review example and only bloat the asset.
MAX_SENTENCE_CHARS = 220

#: Tokens in the `B:` line are separated by whitespace.
TOKEN_SPLIT = re.compile(r"\s+")
#: A token's dictionary form is everything before its first reading/sense/inflection marker.
BASE_SPLIT = re.compile(r"[\(\[\{]")
#: The reading inside a token, e.g. 会う(あう).
READING = re.compile(r"\(([^)]+)\)")
#: The spelling used in the sentence, e.g. 有難う{ありがとう}. A kanji word the sentence writes in
#: kana only carries its kana here, so a card spelled ありがとう needs this to be reachable.
INFLECTION = re.compile(r"\{([^}]*)\}")

KANA_RANGE = ((0x3040, 0x30FF), (0x31F0, 0x31FF))


def is_kana(text):
    return bool(text) and all(
        char == "\u30fc" or any(lo <= ord(char) <= hi for lo, hi in KANA_RANGE)
        for char in text
    )


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_archive():
    """Return the path of the corpus, downloading and verifying it once into a temp cache."""
    os.makedirs(DOWNLOAD_CACHE, exist_ok=True)
    path = os.path.join(DOWNLOAD_CACHE, ARCHIVE_FILENAME)
    if os.path.exists(path) and sha256_file(path) == ARCHIVE_SHA256:
        print(f"archive cache hit: {path}")
        return path
    print(f"downloading {SOURCE_URL}")
    tmp_path = path + ".part"
    with urllib.request.urlopen(SOURCE_URL) as response, open(tmp_path, "wb") as out:
        shutil.copyfileobj(response, out)
    actual = sha256_file(tmp_path)
    if actual != ARCHIVE_SHA256:
        os.remove(tmp_path)
        raise SystemExit(f"SHA-256 mismatch: expected {ARCHIVE_SHA256}, got {actual}")
    os.replace(tmp_path, path)
    print(f"verified SHA-256 {actual}")
    return path


def sentence_terms(annotation):
    """The content-word forms a sentence's `B:` line carries, as a set."""
    terms = set()
    for raw in TOKEN_SPLIT.split(annotation):
        token = raw.rstrip("~")
        if not token:
            continue
        base = BASE_SPLIT.split(token, 1)[0]
        if base and not (len(base) == 1 and is_kana(base)):
            terms.add(base)
        match = READING.search(token)
        if match:
            reading = match.group(1).rstrip("~")
            if reading and not (len(reading) == 1 and is_kana(reading)):
                terms.add(reading)
        inflection = INFLECTION.search(token)
        if inflection:
            spelling = inflection.group(1).rstrip("~")
            # Only a kana spelling: an inflected kanji form (会う{会えない}) is not a dictionary form
            # and would add noise, while a kana spelling of a kanji word is the only way a card
            # spelled that way can be found.
            if len(spelling) >= 2 and is_kana(spelling):
                terms.add(spelling)
    return terms


def parse_corpus(gz_path):
    """Yield (japanese, english, terms) for every complete A/B pair in the corpus."""
    pending = None
    with gzip.open(gz_path, "rt", encoding="utf-8") as fh:
        for line in fh:
            line = line.rstrip("\n")
            if line.startswith("A: "):
                body = line[3:]
                if "\t" not in body:
                    pending = None
                    continue
                japanese, rest = body.split("\t", 1)
                english = rest.split("#ID=", 1)[0].strip()
                japanese = japanese.strip()
                if not japanese or not english or len(japanese) > MAX_SENTENCE_CHARS:
                    pending = None
                    continue
                pending = [japanese, english]
            elif line.startswith("B: ") and pending is not None:
                terms = sentence_terms(line[3:])
                if terms:
                    yield pending[0], pending[1], terms
                pending = None


def encode_varint(value):
    out = bytearray()
    while True:
        b = value & 0x7F
        value >>= 7
        if value:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def encode_delta_varints(ranks):
    out = bytearray()
    prev = 0
    for idx, rank in enumerate(ranks):
        delta = rank if idx == 0 else rank - prev
        assert delta >= 0
        out.extend(encode_varint(delta))
        prev = rank
    return bytes(out)


def decode_delta_varints(data, limit):
    ranks = []
    pos = 0
    prev = 0
    while pos < len(data) and len(ranks) < limit:
        value = 0
        shift = 0
        while True:
            b = data[pos]
            pos += 1
            value |= (b & 0x7F) << shift
            if (b & 0x80) == 0:
                break
            shift += 7
        rank = value if not ranks else prev + value
        ranks.append(rank)
        prev = rank
    return ranks


class BlockPackWriter:
    def __init__(self, fh, schema_version):
        self.fh = fh
        self.schema_version = schema_version
        self.fh.write(b"\x00" * HEADER_SIZE)
        self.index = []
        self.buf = bytearray()
        self.first_key = None
        self.prev_key = None
        self.current_target = 16384

    def start_group(self, target_block_bytes):
        self.flush()
        self.current_target = target_block_bytes

    def add(self, key, value):
        assert len(key) <= 0xFFFF, f"key too long: {len(key)}"
        assert len(value) <= 0xFFFFFFFF, f"value too long: {len(value)}"
        if self.prev_key is not None:
            assert key > self.prev_key, f"keys must be strictly ascending: {self.prev_key!r} >= {key!r}"
        self.prev_key = key
        record = struct.pack("<HI", len(key), len(value)) + key + value
        if self.buf and len(self.buf) + len(record) > self.current_target:
            self.flush()
        if not self.buf:
            self.first_key = key
        self.buf.extend(record)

    def flush(self):
        if not self.buf:
            return
        offset = self.fh.tell()
        assert offset < (1 << 32), f"block offset exceeds uint32: {offset}"
        comp = zlib.compressobj(9, zlib.DEFLATED, -15)
        compressed = comp.compress(bytes(self.buf)) + comp.flush()
        self.fh.write(compressed)
        self.index.append((offset, self.first_key))
        self.buf.clear()
        self.first_key = None

    def finish(self):
        self.flush()
        index_offset = self.fh.tell()
        assert index_offset < (1 << 32), f"indexOffset exceeds uint32: {index_offset}"
        index_bytes = bytearray()
        for offset, first_key in self.index:
            index_bytes.extend(struct.pack("<IH", offset, len(first_key)))
            index_bytes.extend(first_key)
        self.fh.write(index_bytes)
        header = struct.pack(
            "<8sIIQII",
            PACK_MAGIC,
            PACK_FORMAT_VERSION,
            self.schema_version,
            index_offset,
            len(index_bytes),
            len(self.index),
        )
        self.fh.seek(0)
        self.fh.write(header)
        return len(self.index)


class BlockPackReader:
    def __init__(self, path, expected_schema_version):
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

    def get(self, key):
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


def build_pack(gz_path, pack_path):
    sentences = []
    for sentence_id, (japanese, english, terms) in enumerate(parse_corpus(gz_path), start=1):
        sentences.append((len(japanese), sentence_id, japanese, english, terms))
        if sentence_id % 20000 == 0:
            print(f"  {sentence_id} sentences…")

    sentences.sort(key=lambda item: (item[0], item[1]))

    postings = defaultdict(list)
    term_row_count = 0
    for rank, (_, _, _, _, terms) in enumerate(sentences):
        for term in terms:
            postings[term].append(rank)
            term_row_count += 1

    with open(pack_path, "wb") as fh:
        writer = BlockPackWriter(fh, SCHEMA_VERSION)
        writer.start_group(SENTENCE_BLOCK_BYTES)
        for rank, (_, _, japanese, english, _) in enumerate(sentences):
            jp_bytes = japanese.encode("utf-8")
            en_bytes = english.encode("utf-8")
            assert len(jp_bytes) <= 65535, f"japanese UTF-8 too long: {len(jp_bytes)}"
            key = b"\x00" + struct.pack(">I", rank)
            value = struct.pack("<H", len(jp_bytes)) + jp_bytes + en_bytes
            writer.add(key, value)

        writer.start_group(POSTING_BLOCK_BYTES)
        sorted_terms = sorted((term.encode("utf-8"), term) for term in postings)
        for term_bytes, term in sorted_terms:
            key = b"\x01" + term_bytes
            value = encode_delta_varints(postings[term])
            writer.add(key, value)

        block_count = writer.finish()

    return len(sentences), term_row_count, len(postings), block_count


def probe(pack_path):
    """Run the probe lookups and return {probe: [(japanese, english)]}; empty probe fails build."""
    results = {}
    with BlockPackReader(pack_path, SCHEMA_VERSION) as reader:
        for term in PROBES:
            raw_postings = reader.get(b"\x01" + term.encode("utf-8"))
            if raw_postings is None:
                results[term] = []
                continue
            ranks = decode_delta_varints(raw_postings, 3)
            hits = []
            for rank in ranks:
                raw_sentence = reader.get(b"\x00" + struct.pack(">I", rank))
                if raw_sentence is None:
                    raise SystemExit(f"missing sentence rank {rank} for probe {term}")
                jp_len = struct.unpack_from("<H", raw_sentence, 0)[0]
                japanese = raw_sentence[2 : 2 + jp_len].decode("utf-8")
                english = raw_sentence[2 + jp_len :].decode("utf-8")
                hits.append((japanese, english))
            results[term] = hits
    return results


def copy_asset(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)


def write_data_md(pack_path, sentence_count, term_row_count, distinct_terms, block_count):
    os.makedirs(os.path.dirname(DATA_MD_PATH), exist_ok=True)
    size_bytes = os.path.getsize(pack_path)
    size_mb = size_bytes / (1024 * 1024)
    lines = [
        "# Example-sentence data",
        "",
        "Generated by `tools/build_examples_db.py` from the Tanaka Corpus.",
        "",
        f"- Source: `{SOURCE_URL}` (SHA-256 `{ARCHIVE_SHA256}`)",
        f"- Licence: {LICENSE_LINE}",
        f"- Asset: `app/src/main/assets/db/examples.pack` ({size_mb:.1f} MB / {size_bytes:,} bytes, format v{PACK_FORMAT_VERSION}, schema v{SCHEMA_VERSION})",
        f"- Sentences: {sentence_count:,}",
        f"- Indexed word rows: {term_row_count:,}",
        f"- Distinct terms: {distinct_terms:,}",
        f"- Compressed blocks: {block_count:,}",
        "",
        "Stored as an uncompressed BlockPack asset (`noCompress += \"pack\"`) and read directly from",
        "the APK via `AssetFileDescriptor` + `FileChannel` with zero copying to `filesDir`.",
        "Sentences are pre-sorted shortest first; postings store delta-varint ranks.",
        "",
        "## Probes",
        "",
        "| Word | First example |",
        "| --- | --- |",
    ]
    rows = probe(pack_path)
    for term in PROBES:
        hits = rows[term]
        if not hits:
            raise SystemExit(f"probe {term} has no rows")
        japanese, english = hits[0]
        lines.append(f"| {term} | {japanese} — {english} |")
    lines.append("")
    with open(DATA_MD_PATH, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))


def main():
    gz_path = download_archive()
    work_dir = tempfile.mkdtemp(prefix="gaten-examples-")
    try:
        built = os.path.join(work_dir, "examples.pack")
        sentence_count, term_row_count, distinct_terms, block_count = build_pack(gz_path, built)
        rows = probe(built)
        for term in PROBES:
            if not rows[term]:
                raise SystemExit(f"probe {term} has no rows")
        copy_asset(built, ASSET_PATH)
        write_data_md(built, sentence_count, term_row_count, distinct_terms, block_count)
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
    size_bytes = os.path.getsize(ASSET_PATH)
    print(f"wrote {ASSET_PATH} ({size_bytes:,} bytes)")
    print(
        f"{sentence_count:,} sentences, {term_row_count:,} indexed rows, "
        f"{distinct_terms:,} distinct terms, {block_count:,} blocks"
    )
    print(f"licence: {LICENSE_LINE}")


if __name__ == "__main__":
    sys.exit(main())
