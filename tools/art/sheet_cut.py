"""사용자 도트 시트(2026-12-23, 1312×1199: 위 4줄 보스 얼굴 20 · 5줄 주인공·조력자 4 · 맨 아래 폭발 8)를 게임 규격으로 자름.
초상화: 머리·어깨로 바짝 잘라 52×52(대사 상자에 1:1), 얼굴마다 32색, 알파 이진 → <assets>/portraits/B01~B20, H01~H04.png
폭발: 64×64, 기존 폭발 시트(<assets>/fx/explosion_l 등)에서 뽑은 64색 팔레트, 알파 이진 → <assets>/fx_burst/burst_1~8.png
(128px를 부드럽게 줄여 그리면 기존 도트 그림 위에 뿌옇게 떠 보여서, 표시 크기 그대로의 도트로 만듦)
usage: python3 -I tools/art/sheet_cut.py <시트 이미지> public/assets
"""
import sys, os, statistics
from PIL import Image, ImageDraw

src, assets = sys.argv[1:3]
out = assets; fxdir = assets + '/fx'
im = Image.open(src).convert('RGBA')
W, H = im.size
a = im.split()[3]
d = a.load()


def colsegs(y0, y1, minw=15):
    box = a.crop((0, y0, W, y1)); w, h = box.size; dd = box.load()
    cols = [sum(1 for y in range(0, h, 2) if dd[x, y] > 40) for x in range(w)]
    segs = []; inb = False
    for x, v in enumerate(cols):
        if v > 1 and not inb: s = x; inb = True
        elif v <= 1 and inb:
            if x - s > minw: segs.append((s, x))
            inb = False
    if inb: segs.append((s, w))
    return segs


rows = [sum(1 for x in range(0, W, 2) if d[x, y] > 40) for y in range(H)]
split = min(range(540, 640), key=lambda y: rows[y])
bands = [(14, 204), (210, 385), (391, split), (split, 776), (784, 976), (981, 1158)]
faces = []; bursts = []
for i, (y0, y1) in enumerate(bands):
    for (x0, x1) in colsegs(y0, y1):
        c = im.crop((x0, y0, x1, y1)); bb = c.split()[3].point(lambda v: 255 if v > 20 else 0).getbbox()
        (bursts if i == 5 else faces).append(c.crop(bb))
names = [f'B{i+1:02d}' for i in range(20)] + ['H01', 'H02', 'H03', 'H04']
assert len(faces) == 24 and len(bursts) == 8, (len(faces), len(bursts))


def resize_pm(c, size):
    # 알파 가장자리가 검게 번지지 않게 premultiplied로 줄임
    return c.convert('RGBa').resize(size, Image.BOX).convert('RGBA')


def harden(img, thr):
    r, g, b, al = img.split()
    return Image.merge('RGBA', (r, g, b, al.point(lambda v: 255 if v >= thr else 0)))


def palette_of(pixels, n):
    strip = Image.new('RGB', (len(pixels), 1)); strip.putdata(pixels)
    return strip.quantize(colors=n, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)


def apply_pal(img, pal):
    al = img.split()[3]
    q = img.convert('RGB').quantize(palette=pal, dither=Image.Dither.NONE).convert('RGB')
    q.putalpha(al)
    blank = Image.new('RGBA', img.size, (0, 0, 0, 0))
    return Image.composite(q, blank, al)


def opaque(img, step=1):
    px = img.load(); w, h = img.size
    return [px[x, y][:3] for y in range(0, h, step) for x in range(0, w, step) if px[x, y][3] >= 200]


def head_crop(c, k):
    w, h = c.size; al = c.split()[3].load()
    xs = [x for y in range(int(h * 0.05), int(h * 0.35)) for x in range(w) if al[x, y] > 128]
    hx = statistics.median(xs) if xs else w / 2
    S = round(h * k)
    x0 = round(hx - S / 2)
    if S <= w: x0 = max(0, min(w - S, x0))
    y0 = -round(S * 0.03)
    o = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    o.paste(c, (-x0, -y0))
    return o


def fix_h02(c):
    """H02 머리띠 오른쪽의 붉은 얼룩(확대하면 핏자국처럼 보임, PRD §1) → 같은 밝기의 카키(천 얼룩)로.
    자리: 128칸에 맞춰 넣었을 때 x60~76, y36~45(머리띠 오른쪽). 천·외곽선은 r-g<32, 얼룩만 r-g>=38."""
    w, h = c.size; px = c.load()
    k = min(128 / w, 128 / h); cw, ch = round(w * k), round(h * k); ox, oy = (128 - cw) // 2, 128 - ch
    sx = lambda v: int((v - ox) / k); sy = lambda v: int((v - oy) / k)
    n = 0
    for y in range(max(0, sy(36)), min(h, sy(46))):
        for x in range(max(0, sx(60)), min(w, sx(77))):
            r, g, b, al = px[x, y]
            if al < 128 or r - g < 36: continue
            L = 0.299 * r + 0.587 * g + 0.114 * b
            px[x, y] = (min(255, int(L * 1.12)), min(255, int(L * 0.98)), min(255, int(L * 0.82)), al); n += 1
    return c, n


os.makedirs(out + '/portraits', exist_ok=True); os.makedirs(out + '/fx_burst', exist_ok=True)
P = 52
new_faces = {}
for n, c in zip(names, faces):
    c = c.copy()
    if n == 'H02':
        c, cnt = fix_h02(c); print('H02 recolored px', cnt)
    sq = head_crop(c, 0.74)
    p = harden(resize_pm(sq, (P, P)), 128)
    p = apply_pal(p, palette_of(opaque(p), 32))
    p.save(f'{out}/portraits/{n}.png'); new_faces[n] = p

# 기존 폭발 시트 팔레트(64색)
pix = []
for f in ['explosion_l', 'explosion_s', 'dust', 'flare_smoke', 'embers', 'dirt_spray', 'dust_ring', 'burst_shell', 'hit_spark']:
    pth = f'{fxdir}/{f}.png'
    if os.path.exists(pth): pix += opaque(Image.open(pth).convert('RGBA'), 2)
fxpal = palette_of(pix, 64)
print('fx palette from px', len(pix))
B = 64
new_bursts = []
for i, c in enumerate(bursts):
    k = min(B / c.width, B / c.height)
    c2 = resize_pm(c, (max(1, round(c.width * k)), max(1, round(c.height * k))))
    o = Image.new('RGBA', (B, B), (0, 0, 0, 0)); o.paste(c2, ((B - c2.width) // 2, (B - c2.height) // 2))
    o = apply_pal(harden(o, 100), fxpal)
    o.save(f'{out}/fx_burst/burst_{i+1}.png'); new_bursts.append(o)

print('portraits', len(new_faces), 'bursts', len(new_bursts))
