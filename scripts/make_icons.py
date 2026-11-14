"""Draws Runnering's phone and app icons from the Striding R, into public/.

The mark is the one in src/components/Logo.tsx: the R's stem kicks back like a
trailing leg and its leg strides forward, white on the app's near-black. Each
icon is drawn four times larger and scaled down, so the edges are smooth.

    python scripts/make_icons.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

INK = '#10110E'
WHITE = '#FFFFFF'
OUT = Path(__file__).resolve().parent.parent / 'public'

# The mark's three strokes in its 200-unit box: lines (L) and cubic curves (C).
PATHS = [
    [('M', 66, 38), ('L', 64, 116), ('L', 48, 142), ('L', 28, 136)],
    [('M', 66, 40), ('C', 104, 32, 132, 46, 130, 70), ('C', 128, 92, 100, 100, 68, 96)],
    [('M', 84, 98), ('L', 114, 120), ('L', 110, 152), ('L', 130, 154)],
]
STROKE = 20


def points(path, steps=32):
    """The path as a list of points, curves split into short straight pieces."""
    out = []
    for cmd, *a in path:
        if cmd in ('M', 'L'):
            out.append((a[0], a[1]))
        else:
            x0, y0 = out[-1]
            x1, y1, x2, y2, x3, y3 = a
            for i in range(1, steps + 1):
                t = i / steps
                u = 1 - t
                out.append((
                    u**3 * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t**3 * x3,
                    u**3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t**3 * y3,
                ))
    return out


def icon(size, scale, rounded):
    """An icon `size` pixels square; `scale` is the mark's size, as in Logo.tsx (0.82)."""
    big = size * 4
    img = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    if rounded:
        draw.rounded_rectangle([0, 0, big - 1, big - 1], radius=round(big * 0.24), fill=INK)
    else:
        draw.rectangle([0, 0, big, big], fill=INK)
    k = big / 200

    def at(x, y):
        # The same placing as Logo.tsx: translate(100 100) scale(s) translate(-80 -94).
        return ((100 + scale * (x - 80)) * k, (100 + scale * (y - 94)) * k)

    width = STROKE * scale * k
    r = width / 2
    for path in PATHS:
        pts = [at(x, y) for x, y in points(path)]
        draw.line(pts, fill=WHITE, width=round(width))
        # A round pen: a dot at every point closes the gaps where short pieces meet on a
        # curve, and rounds the joins and the ends.
        for x, y in pts:
            draw.ellipse([x - r, y - r, x + r, y + r], fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


def main():
    OUT.mkdir(exist_ok=True)
    # iPhone: a full square; iOS rounds the corners itself.
    icon(180, 0.82, rounded=False).convert('RGB').save(OUT / 'apple-touch-icon.png')
    # Android and installed apps: the rounded square, as in the side menu and browser tab.
    icon(192, 0.82, rounded=True).save(OUT / 'icon-192.png')
    icon(512, 0.82, rounded=True).save(OUT / 'icon-512.png')
    # Android masks: a full square with the mark inside the middle 80%, so no mask clips it.
    icon(512, 0.72, rounded=False).convert('RGB').save(OUT / 'icon-maskable-512.png')
    print('Wrote', ', '.join(p.name for p in sorted(OUT.glob('*.png'))))


if __name__ == '__main__':
    main()
