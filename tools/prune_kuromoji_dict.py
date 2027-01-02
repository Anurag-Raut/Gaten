#!/usr/bin/env python3
"""Prune Kuromoji IPADIC tokenInfo files to keep only tokenInfo and reading."""

import os
import struct
import sys
import zipfile

DICT_ENTRY = "com/atilika/kuromoji/ipadic/tokenInfoDictionary.bin"
FEATURES_ENTRY = "com/atilika/kuromoji/ipadic/tokenInfoFeaturesMap.bin"
POS_MAP_NAME = "tokenInfoPartOfSpeechMap.bin"
DICT_NAME = "tokenInfoDictionary.bin"
FEATURES_NAME = "tokenInfoFeaturesMap.bin"

HEADER_SIZE = 20
READING_FEATURE_INDEX = 1
MAX_SHORT = 32767


def strip_length_prefix(raw: bytes, label: str) -> bytes:
    if len(raw) < 4:
        raise ValueError(f"{label}: truncated length prefix ({len(raw)} bytes)")
    payload_len = struct.unpack_from(">I", raw, 0)[0]
    if payload_len != len(raw) - 4:
        raise ValueError(
            f"{label}: length prefix {payload_len} != actual payload {len(raw) - 4}"
        )
    return raw[4:]


def parse_features_map(raw: bytes) -> list[bytes]:
    fbuf = strip_length_prefix(raw, FEATURES_ENTRY)
    count = struct.unpack_from(">i", fbuf, 0)[0]
    if count < 0 or 4 + count * 4 > len(fbuf):
        raise ValueError(f"{FEATURES_ENTRY}: invalid entry count {count}")
    features: list[bytes] = []
    for i in range(count):
        str_off = struct.unpack_from(">i", fbuf, 4 + i * 4)[0]
        str_len = struct.unpack_from(">h", fbuf, str_off)[0]
        if str_len < 0 or str_off + 2 + str_len > len(fbuf):
            raise ValueError(
                f"{FEATURES_ENTRY}: invalid string at index {i} (off={str_off}, len={str_len})"
            )
        features.append(fbuf[str_off + 2 : str_off + 2 + str_len])
    return features


def pack_string_value_map(values: list[bytes]) -> bytes:
    count = len(values)
    header = bytearray(4 + count * 4)
    struct.pack_into(">i", header, 0, count)
    body = bytearray()
    offset = len(header)
    for i, value in enumerate(values):
        if len(value) > MAX_SHORT:
            raise ValueError(f"String exceeds signed short limit: {len(value)} bytes")
        struct.pack_into(">i", header, 4 + i * 4, offset)
        body.extend(struct.pack(">h", len(value)))
        body.extend(value)
        offset += 2 + len(value)
    payload = bytes(header) + bytes(body)
    return struct.pack(">I", len(payload)) + payload


def write_atomic(path: str, data: bytes) -> None:
    tmp_path = f"{path}.tmp"
    with open(tmp_path, "wb") as f:
        f.write(data)
    os.replace(tmp_path, path)


def prune(jar_path: str, out_dir: str) -> None:
    with zipfile.ZipFile(jar_path, "r") as zf:
        raw_dict = zf.read(DICT_ENTRY)
        raw_features = zf.read(FEATURES_ENTRY)

    old_features = parse_features_map(raw_features)
    buf = strip_length_prefix(raw_dict, DICT_ENTRY)
    if len(buf) < HEADER_SIZE:
        raise ValueError(f"{DICT_ENTRY}: truncated header ({len(buf)} bytes)")

    buffer_size, word_count, token_info_count, pos_info_count, feature_count = (
        struct.unpack_from(">iiiii", buf, 0)
    )
    if token_info_count != 3 or feature_count <= READING_FEATURE_INDEX:
        raise ValueError(
            f"Unexpected tokenInfo header: token={token_info_count}, pos={pos_info_count}, feature={feature_count}"
        )

    entry_size = token_info_count * 2 + pos_info_count + feature_count * 4
    expected_size = HEADER_SIZE + word_count * entry_size
    if expected_size != len(buf):
        raise ValueError(
            f"Unexpected buffer size: expected={expected_size}, actual={len(buf)} (header={buffer_size})"
        )

    reading_offset_in_entry = (
        token_info_count * 2 + pos_info_count + READING_FEATURE_INDEX * 4
    )

    records: list[tuple[int, int, int, bytes]] = []
    unique_readings_set: set[bytes] = set()
    for word_id in range(word_count):
        pos = HEADER_SIZE + word_id * entry_size
        left_id, right_id, word_cost = struct.unpack_from(">hhh", buf, pos)
        reading_old_id = struct.unpack_from(">i", buf, pos + reading_offset_in_entry)[0]
        reading = old_features[reading_old_id]
        records.append((left_id, right_id, word_cost, reading))
        unique_readings_set.add(reading)

    unique_readings = sorted(unique_readings_set)
    reading_to_id = {reading: idx for idx, reading in enumerate(unique_readings)}

    pruned_features_bytes = pack_string_value_map(unique_readings)

    new_entry_size = 10
    new_buffer_size = HEADER_SIZE + word_count * new_entry_size
    dict_payload = bytearray(new_buffer_size)
    struct.pack_into(">iiiii", dict_payload, 0, new_buffer_size, word_count, 3, 0, 1)
    for word_id, (left_id, right_id, word_cost, reading) in enumerate(records):
        pos = HEADER_SIZE + word_id * new_entry_size
        struct.pack_into(
            ">hhhi", dict_payload, pos, left_id, right_id, word_cost, reading_to_id[reading]
        )
    pruned_dict_bytes = struct.pack(">I", len(dict_payload)) + bytes(dict_payload)

    pruned_pos_bytes = pack_string_value_map([b"*"])

    os.makedirs(out_dir, exist_ok=True)
    write_atomic(os.path.join(out_dir, FEATURES_NAME), pruned_features_bytes)
    write_atomic(os.path.join(out_dir, DICT_NAME), pruned_dict_bytes)
    write_atomic(os.path.join(out_dir, POS_MAP_NAME), pruned_pos_bytes)


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(f"Usage: {argv[0]} <path-to-kuromoji-ipadic.jar> <output-dir>", file=sys.stderr)
        return 1
    prune(argv[1], argv[2])
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
