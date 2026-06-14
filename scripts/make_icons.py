#!/usr/bin/env python3
"""Generate Patches PWA icons — original quilt-block artwork, stdlib only.

Renders a four-patch quilt block: a 2x2 grid of rounded square "patches" in our
own vivid palette, separated by thin white seams, on a white rounded-square
background. Anti-aliased via signed-distance fields; written as raw RGBA PNGs
with zlib/struct (no external imaging libraries).

Outputs (relative to repo root):
  icons/icon-192.png          192x192, rounded-square with transparent corners
  icons/icon-512.png          512x512, rounded-square with transparent corners
  icons/apple-touch-icon.png  180x180, full-bleed opaque (iOS applies its own mask)
"""
import os
import struct
import zlib

# Four original patch hues (a subset of the in-app palette).
PATCHES = [
    (30, 144, 255),    # --p-blue   #1E90FF  top-left
    (240, 122, 26),    # --p-orange #F07A1A  top-right
    (31, 168, 90),     # --p-green  #1FA85A  bottom-left
    (108, 77, 242),    # --p-indigo #6C4DF2  bottom-right
]
BG = (255, 255, 255)   # white background / seams


def sd_rounded_rect(x, y, cx, cy, halfw, halfh, r):
    dx = abs(x - cx) - (halfw - r)
    dy = abs(y - cy) - (halfh - r)
    ox, oy = max(dx, 0.0), max(dy, 0.0)
    return (ox * ox + oy * oy) ** 0.5 + min(max(dx, dy), 0.0) - r


def coverage(d):
    """SDF -> pixel coverage with ~1px anti-aliasing."""
    return max(0.0, min(1.0, 0.5 - d))


def render(size, rounded_bg):
    S = float(size)
    c = S / 2.0
    corner = 0.225 * S          # outer background rounding
    seam = 0.022 * S            # half the white seam between patches
    margin = 0.135 * S          # gap from icon edge to the block
    patch_r = 0.055 * S         # rounding on each patch
    inner = (S - 2 * margin)    # full block extent
    half_cell = (inner / 2.0 - seam) / 2.0  # half-size of one patch
    # Centers of the 2x2 patches.
    off = inner / 4.0
    centers = [
        (c - off, c - off),
        (c + off, c - off),
        (c - off, c + off),
        (c + off, c + off),
    ]

    rows = []
    for j in range(size):
        y = j + 0.5
        row = bytearray()
        for i in range(size):
            x = i + 0.5
            a_bg = coverage(sd_rounded_rect(x, y, c, c, S / 2.0, S / 2.0, corner)) if rounded_bg else 1.0
            r = float(BG[0])
            g = float(BG[1])
            b = float(BG[2])
            for (px, py), (pr, pg, pb) in zip(centers, PATCHES):
                d = sd_rounded_rect(x, y, px, py, half_cell, half_cell, patch_r)
                a = coverage(d)
                if a > 0.0:
                    r = pr * a + r * (1 - a)
                    g = pg * a + g * (1 - a)
                    b = pb * a + b * (1 - a)
            row += bytes((int(r + 0.5), int(g + 0.5), int(b + 0.5), int(a_bg * 255 + 0.5)))
        rows.append(bytes(row))
    return rows


def write_png(path, size, rows):
    def chunk(tag, data):
        body = tag + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body))

    raw = b''.join(b'\x00' + r for r in rows)  # filter type 0 per scanline
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(raw, 9))
           + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)


def main():
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'icons')
    os.makedirs(out, exist_ok=True)
    for name, size, rounded in (
        ('icon-192.png', 192, True),
        ('icon-512.png', 512, True),
        ('apple-touch-icon.png', 180, False),
    ):
        path = os.path.join(out, name)
        write_png(path, size, render(size, rounded))
        print('wrote', os.path.normpath(path))


if __name__ == '__main__':
    main()
