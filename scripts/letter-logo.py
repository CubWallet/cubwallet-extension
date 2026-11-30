#!/usr/bin/env python3
"""Generate a clearly-placeholder letter avatar PNG for a whitelisted asset that has no real logo yet.

usage: python3 scripts/letter-logo.py SYMBOL out.png
The avatar is a flat coloured circle with the asset's base ticker (text after the last dot, max 4 chars).
Replace it with the project's real logo (PNG, square, <= 256x256, <= 64 KB) when available.
"""
import hashlib, sys
from PIL import Image, ImageDraw, ImageFont

def main(sym: str, out: str, size: int = 128):
    base = sym.split('.')[-1][:4].upper()
    h = hashlib.sha256(sym.encode()).digest()
    hue = h[0] / 255
    import colorsys
    r, g, b = (int(c * 255) for c in colorsys.hls_to_rgb(hue, 0.42, 0.55))
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse((0, 0, size - 1, size - 1), fill=(r, g, b, 255))
    font_size = {1: 64, 2: 56, 3: 44, 4: 34}[len(base)]
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', font_size)
    bbox = d.textbbox((0, 0), base, font=font)
    w, hh = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text(((size - w) / 2 - bbox[0], (size - hh) / 2 - bbox[1]), base, font=font, fill=(255, 255, 255, 255))
    img.save(out, optimize=True)

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
