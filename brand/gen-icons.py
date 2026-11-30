#!/usr/bin/env python3
"""Cut the bear out of bear-logo-source.jpg and write tight, transparent icons.

The bear fills ~92–96% of each square (MetaMask-like: almost edge-to-edge,
~0–2px padding at 16/32). No rounded white card.
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SRC = Path(__file__).resolve().parent / 'bear-logo-source.jpg'

# chroma below this is treated as background (white / soft shadow)
CHROMA_LO = 12
CHROMA_HI = 28
# keep a couple of source pixels of antialiasing around the tight bbox
BBOX_PAD = 2

# max(content) / canvas for each size — match MetaMask's 16/32 ~0.94–1.0 fill
FILL = {16: 15 / 16, 32: 30 / 32, 48: 46 / 48, 128: 122 / 128, 256: 244 / 256, 1024: 0.94}


def extract_bear(src: Image.Image) -> Image.Image:
    rgb = src.convert('RGB')
    arr = np.array(rgb)
    r, g, b = (arr[:, :, i].astype(np.int16) for i in range(3))
    chroma = np.maximum(np.maximum(np.abs(r - g), np.abs(r - b)), np.abs(g - b))
    alpha = np.clip((chroma.astype(np.float32) - CHROMA_LO) / (CHROMA_HI - CHROMA_LO) * 255, 0, 255).astype(np.uint8)
    rgba = np.dstack([arr, alpha])
    ys, xs = np.where(alpha > 32)
    if len(xs) == 0:
        raise SystemExit('no bear pixels found in source')
    x0, x1 = int(xs.min()) - BBOX_PAD, int(xs.max()) + BBOX_PAD
    y0, y1 = int(ys.min()) - BBOX_PAD, int(ys.max()) + BBOX_PAD
    x0, y0 = max(0, x0), max(0, y0)
    x1, y1 = min(arr.shape[1] - 1, x1), min(arr.shape[0] - 1, y1)
    cropped = Image.fromarray(rgba[y0:y1 + 1, x0:x1 + 1], 'RGBA')
    print(f'bear bbox {x0,y0,x1,y1} crop {cropped.size}')
    return cropped


def fit(cropped: Image.Image, size: int, fill: float) -> Image.Image:
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    max_side = max(1, int(round(size * fill)))
    w, h = cropped.size
    scale = max_side / max(w, h)
    nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
    img = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
    if size <= 32:
        # slight unsharp so ears and eyes survive the last downsample
        img = img.filter(ImageFilter.UnsharpMask(radius=0.6 if size == 16 else 0.8, percent=140 if size == 16 else 110, threshold=1))
    x = (size - nw) // 2
    y = (size - nh) // 2
    canvas.alpha_composite(img, (x, y))
    return canvas


def content_fill(im: Image.Image) -> float:
    a = np.array(im)
    ys, xs = np.where(a[:, :, 3] > 16)
    if len(xs) == 0:
        return 0.0
    return max(int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)) / max(im.size)


def main():
    cropped = extract_bear(Image.open(SRC))
    master = fit(cropped, 1024, FILL[1024])
    out_logo = ROOT / 'static' / 'brand' / 'logo.png'
    brand_logo = ROOT / 'brand' / 'logo.png'
    out_logo.parent.mkdir(parents=True, exist_ok=True)
    master.save(out_logo, 'PNG', optimize=True)
    master.save(brand_logo, 'PNG', optimize=True)
    print(f'logo 1024 fill={content_fill(master):.3f} -> {out_logo} and {brand_logo}')
    icons = ROOT / 'static' / 'icons'
    icons.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128, 256):
        im = fit(cropped, size, FILL[size])
        path = icons / f'icon{size}.png'
        im.save(path, 'PNG', optimize=True)
        print(f'icon{size} fill={content_fill(im):.3f} {im.size} -> {path}')


if __name__ == '__main__':
    main()
