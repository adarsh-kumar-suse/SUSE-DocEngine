"""Generate a synthetic DOCX fixture; it contains no customer or user data."""

import argparse
import io
import struct
import zlib
from pathlib import Path
from docx import Document

MARKER = "DOCENGINE-CONTAINER-PORTABLE-MARKER"


def chunk(kind, data):
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data))
    )


def make_fixture(output):
    header = struct.pack(">IIBBBBB", 2400, 600, 8, 2, 0, 0, 0)
    pixels = (b"\0" + bytes([20, 100, 80]) * 2400) * 600
    png = (
        bytes.fromhex("89504e470d0a1a0a")
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(pixels))
        + chunk(b"IEND", b"")
    )
    document = Document()
    document.add_paragraph("DocEngine Local Integration - Test", style="Title")
    document.add_paragraph(
        "WSO2 reference configuration synthetic test", style="Subtitle"
    )
    document.add_heading("Introduction", 1)
    document.add_paragraph(
        "This synthetic document validates the private DAPS renderer, project versions, "
        "and durable PostgreSQL and MinIO storage."
    )
    document.add_heading("Verification", 1)
    document.add_paragraph(MARKER)
    document.add_picture(io.BytesIO(png))
    output.parent.mkdir(parents=True, exist_ok=True)
    document.save(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    make_fixture(parser.parse_args().output)
