#!/usr/bin/env python3
"""Cut the CubWallet bear (blue low-poly cub head) out of cub-logo-source.jpg and write tight, transparent icons.

Background removal: flood-fill the near-white background from the image border (scipy.ndimage.label), so the
white muzzle facets inside the head stay opaque. A 3px band around the head gets soft alpha (un-mixed from white)
for clean antialiased edges. The bear fills ~92-96% of each square (MetaMask-like, almost edge-to-edge).
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
SRC = Path(__file__).resolve().parent / 'cub-logo-source.jpg'

# a pixel is "background-like" if it is bright and nearly grey
BG_MIN = 232
BG_CHROMA = 18
EDGE_BAND = 3
BBOX_PAD = 2

# max(content) / canvas for each size
FILL = {16: 16 / 16, 32: 31 / 32, 48: 46 / 48, 128: 122 / 128, 256: 244 / 256, 1024: 0.92}


def extract_bear(src: Image.Image) -> Image.Image:
    arr = np.array(src.convert('RGB')).astype(np.float32)
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
    mn = np.minimum(np.minimum(r, g), b)
    chroma = np.maximum(np.maximum(r, g), b) - mn
    bgish = (mn >= BG_MIN) & (chroma <= BG_CHROMA)
    lab, _ = ndimage.label(bgish)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    bg = np.isin(lab, list(border))
    fg = ~bg
    fg = ndimage.binary_fill_holes(fg)  # anything enclosed by the head is the head (muzzle, eye glints)
    alpha = np.where(fg, 255.0, 0.0)
    # soft edge: pixels near the boundary on either side get alpha from how much white is mixed in
    band = ndimage.binary_dilation(fg, iterations=EDGE_BAND) & ~ndimage.binary_erosion(fg, iterations=EDGE_BAND)
    # local foreground colour: nearest fully-inside pixel
    inner = ndimage.binary_erosion(fg, iterations=EDGE_BAND + 1)
    _, (iy, ix) = ndimage.distance_transform_edt(~inner, return_indices=True)
    fgc = arr[iy, ix]
    # white = t*255 + (1-t)*fg  ->  a = 1 - t, estimated on the channel with the most contrast to white
    ch = np.argmin(fgc, axis=2)
    c = np.take_along_axis(arr, ch[..., None], 2)[..., 0]
    f = np.take_along_axis(fgc, ch[..., None], 2)[..., 0]
    a_est = np.clip((255.0 - c) / np.maximum(1.0, 255.0 - f), 0, 1) * 255
    alpha = np.where(band, a_est, alpha)
    alpha = np.where(inner, 255.0, alpha)
    # un-premultiply against white so edges carry the bear colour, not a white fringe
    a = (alpha / 255.0)[..., None]
    col = np.where(a > 0.02, (arr - (1 - a) * 255.0) / np.maximum(a, 0.02), fgc)
    col = np.where(band[..., None], col, arr)
    rgba = np.dstack([np.clip(col, 0, 255), alpha]).astype(np.uint8)
    ys, xs = np.where(alpha > 32)
    x0, x1 = max(0, int(xs.min()) - BBOX_PAD), min(arr.shape[1] - 1, int(xs.max()) + BBOX_PAD)
    y0, y1 = max(0, int(ys.min()) - BBOX_PAD), min(arr.shape[0] - 1, int(ys.max()) + BBOX_PAD)
    cropped = Image.fromarray(rgba[y0:y1 + 1, x0:x1 + 1], 'RGBA')
    print(f'bear bbox {x0, y0, x1, y1} crop {cropped.size}')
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
    master.resize((512, 512), Image.Resampling.LANCZOS).save(out_logo, 'PNG', optimize=True)  # in-extension copy: 512px is plenty
    master.save(brand_logo, 'PNG', optimize=True)
    print(f'logo 1024 fill={content_fill(master):.3f} -> {out_logo} and {brand_logo}')
    icons = ROOT / 'static' / 'icons'
    icons.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128, 256):
        im = fit(cropped, size, FILL[size])
        path = icons / f'icon{size}.png'
        im.save(path, 'PNG', optimize=True)
        print(f'icon{size} fill={content_fill(im):.3f} {im.size} -> {path}')
    # CubWallet Trade site: header logo + favicon
    pub = ROOT / 'apps' / 'trade' / 'public'
    if pub.is_dir():
        fit(cropped, 256, FILL[256]).save(pub / 'logo.png', 'PNG', optimize=True)
        fit(cropped, 64, 62 / 64).save(pub / 'favicon.png', 'PNG', optimize=True)
        print(f'trade site logo/favicon -> {pub}')


if __name__ == '__main__':
    main()
