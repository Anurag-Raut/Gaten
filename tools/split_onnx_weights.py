#!/usr/bin/env python3
"""Split large ONNX initializers into a 4096-byte-aligned external .data file."""

import os
import sys

ALIGNMENT = 4096
THRESHOLD = 1024

FIELD_GRAPH = 7
FIELD_INITIALIZER = 5
FIELD_RAW_DATA = 9
FIELD_EXTERNAL_DATA = 13
FIELD_DATA_LOCATION = 14
DATA_LOCATION_EXTERNAL = 1


def read_varint(buf, pos, end):
    value = 0
    shift = 0
    while True:
        if pos >= end:
            raise ValueError("Truncated varint")
        byte = buf[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if not (byte & 0x80):
            return value, pos
        shift += 7
        if shift > 63:
            raise ValueError("Varint too long")


def encode_varint(value):
    out = bytearray()
    while value >= 0x80:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.append(value)
    return bytes(out)


def encode_tag(field_number, wire_type):
    return encode_varint((field_number << 3) | wire_type)


def encode_bytes_field(field_number, payload):
    return encode_tag(field_number, 2) + encode_varint(len(payload)) + payload


def encode_varint_field(field_number, value):
    return encode_tag(field_number, 0) + encode_varint(value)


def encode_string_entry(key, value):
    entry = encode_bytes_field(1, key.encode("utf-8")) + encode_bytes_field(2, value.encode("utf-8"))
    return encode_bytes_field(FIELD_EXTERNAL_DATA, entry)


def iter_fields(buf, start, end):
    pos = start
    while pos < end:
        field_start = pos
        tag, pos = read_varint(buf, pos, end)
        field_number = tag >> 3
        wire_type = tag & 0x7
        if wire_type == 0:
            val_start = pos
            _, pos = read_varint(buf, pos, end)
            val_end = pos
        elif wire_type == 1:
            val_start = pos
            pos += 8
            val_end = pos
        elif wire_type == 2:
            length, pos = read_varint(buf, pos, end)
            val_start = pos
            pos += length
            val_end = pos
        elif wire_type == 5:
            val_start = pos
            pos += 4
            val_end = pos
        else:
            raise ValueError(f"Unsupported protobuf wire type {wire_type} at offset {field_start}")
        if pos > end:
            raise ValueError(f"Truncated field {field_number} at offset {field_start}")
        yield field_number, wire_type, field_start, pos, val_start, val_end


def rewrite_tensor(buf, start, end, data_file, data_name, state):
    raw_span = None
    kept = []
    data_location = 0
    for field_no, wire_type, f_start, f_end, v_start, v_end in iter_fields(buf, start, end):
        if field_no == FIELD_RAW_DATA and wire_type == 2:
            raw_span = (v_start, v_end)
        elif field_no == FIELD_DATA_LOCATION and wire_type == 0:
            data_location, _ = read_varint(buf, v_start, v_end)
            kept.append((field_no, f_start, f_end))
        else:
            kept.append((field_no, f_start, f_end))

    if raw_span is None or (raw_span[1] - raw_span[0]) < THRESHOLD:
        return buf[start:end]

    if data_location == DATA_LOCATION_EXTERNAL:
        raise ValueError("Tensor has both raw_data and EXTERNAL data_location")

    raw_start, raw_end = raw_span
    raw_len = raw_end - raw_start
    pad = (-state["offset"]) % ALIGNMENT
    if pad:
        data_file.write(b"\x00" * pad)
        state["offset"] += pad

    offset = state["offset"]
    data_file.write(memoryview(buf)[raw_start:raw_end])
    state["offset"] += raw_len
    state["moved"] += 1

    parts = [
        buf[f_start:f_end]
        for field_no, f_start, f_end in kept
        if field_no not in (FIELD_EXTERNAL_DATA, FIELD_DATA_LOCATION)
    ]
    parts.append(encode_string_entry("location", data_name))
    parts.append(encode_string_entry("offset", str(offset)))
    parts.append(encode_string_entry("length", str(raw_len)))
    parts.append(encode_varint_field(FIELD_DATA_LOCATION, DATA_LOCATION_EXTERNAL))
    return b"".join(parts)


def rewrite_graph(buf, start, end, data_file, data_name, state):
    parts = []
    for field_no, wire_type, f_start, f_end, v_start, v_end in iter_fields(buf, start, end):
        if field_no == FIELD_INITIALIZER and wire_type == 2:
            tensor = rewrite_tensor(buf, v_start, v_end, data_file, data_name, state)
            parts.append(encode_bytes_field(FIELD_INITIALIZER, tensor))
        else:
            parts.append(buf[f_start:f_end])
    return b"".join(parts)


def split_onnx(src_path, dst_path):
    dst_data_path = dst_path + ".data"
    data_name = os.path.basename(dst_data_path)
    dst_dir = os.path.dirname(os.path.abspath(dst_path))
    os.makedirs(dst_dir, exist_ok=True)

    with open(src_path, "rb") as src:
        buf = src.read()

    onnx_part = dst_path + ".part"
    data_part = dst_data_path + ".part"
    state = {"offset": 0, "moved": 0}
    try:
        with open(data_part, "wb") as data_file:
            model_parts = []
            for field_no, wire_type, f_start, f_end, v_start, v_end in iter_fields(buf, 0, len(buf)):
                if field_no == FIELD_GRAPH and wire_type == 2:
                    graph = rewrite_graph(buf, v_start, v_end, data_file, data_name, state)
                    model_parts.append(encode_bytes_field(FIELD_GRAPH, graph))
                else:
                    model_parts.append(buf[f_start:f_end])
            model_bytes = b"".join(model_parts)
        with open(onnx_part, "wb") as onnx_file:
            onnx_file.write(model_bytes)
        os.replace(data_part, dst_data_path)
        os.replace(onnx_part, dst_path)
    except Exception:
        for temp in (onnx_part, data_part):
            if os.path.exists(temp):
                os.remove(temp)
        raise

    return state["moved"], len(model_bytes), state["offset"]


def main(argv):
    if len(argv) != 3:
        sys.stderr.write(f"Usage: {argv[0]} <src.onnx> <dst.onnx>\n")
        return 2
    moved, onnx_size, data_size = split_onnx(argv[1], argv[2])
    print(f"split {argv[1]} -> {argv[2]} ({onnx_size} B) + {argv[2]}.data ({data_size} B), {moved} tensors moved")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
