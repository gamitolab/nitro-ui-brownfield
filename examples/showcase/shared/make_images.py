"""Writes the ten trail images: flat two-tone tiles, a ridge line on a tinted square.

Run with `python3 make_images.py` from this directory. Standard library only, so the output is reproducible
and nothing is downloaded. The PNGs go to images/ and are committed; both host apps ship them as native resources
(iOS: main bundle, Android: res/drawable-nodpi), and React loads them by resource name.
"""
import math
import struct
import zlib
from pathlib import Path

SIZE = 144  # 48 pt at 3x
# Neutral, muted tints: colour on screen means ownership, so photos stay out of the owner palette.
TINTS = [
    ((214, 222, 214), (96, 112, 98)),
    ((222, 220, 206), (120, 112, 86)),
    ((208, 216, 224), (86, 102, 120)),
    ((216, 214, 222), (104, 98, 118)),
    ((224, 214, 208), (122, 98, 88)),
]


def ridge(x: float, seed: int) -> float:
    """Height of the ridge line (0 top, 1 bottom) at x in [0, 1]."""
    a = 0.45 + 0.12 * math.sin(x * (3 + seed % 4) + seed)
    b = 0.08 * math.sin(x * (7 + seed % 3) * 1.7 + seed * 2.3)
    return min(0.85, max(0.2, a + b))


def png(width: int, height: int, rows: list) -> bytes:
    raw = b"".join(b"\x00" + bytes(row) for row in rows)
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def main() -> None:
    out = Path(__file__).parent / "images"
    out.mkdir(exist_ok=True)
    for n in range(1, 11):
        sky, land = TINTS[(n - 1) % len(TINTS)]
        rows = []
        for y in range(SIZE):
            row = []
            for x in range(SIZE):
                colour = land if y / SIZE >= ridge(x / SIZE, n) else sky
                row.extend(colour)
            rows.append(row)
        (out / f"trail_{n:02d}.png").write_bytes(png(SIZE, SIZE, rows))


if __name__ == "__main__":
    main()
