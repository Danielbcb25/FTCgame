"""Rebuild public/icon-192.png, icon-512.png and apple-touch-icon.png from the mark in
src/ui/Logo.tsx. Needs Pillow. Full bleed: phones round the corners themselves."""
from PIL import Image, ImageDraw

N = 2048
S = N / 32
A, B, INK = (255, 197, 61), (240, 100, 30), (27, 36, 48)

ramp = Image.new('RGB', (256, 256))
ramp.putdata([tuple(round(a + (b - a) * (x + y) / 510) for a, b in zip(A, B)) for y in range(256) for x in range(256)])
im = ramp.resize((N, N), Image.BICUBIC)
d = ImageDraw.Draw(im)


def box(x, y, w, h, r):
    d.rounded_rectangle([x * S, y * S, (x + w) * S, (y + h) * S], r * S, fill=INK)


for x in (4, 23.6):
    for y in (6.5, 17.9):
        box(x, y, 4.4, 7.6, 1.6)
box(9.8, 5, 12.4, 22, 3.4)
# the triangle, with its corners rounded by a thick joined outline
tri = [(14.1, 12.4), (14.1, 19.6), (19.5, 16)]
pts = [(x * S, y * S) for x, y in tri]
d.polygon(pts, fill=A)
d.line(pts + pts[:2], fill=A, width=round(1.8 * S), joint='curve')
for name, size in (('icon-192', 192), ('icon-512', 512), ('apple-touch-icon', 180)):
    im.resize((size, size), Image.LANCZOS).save(f'public/{name}.png', optimize=True)
