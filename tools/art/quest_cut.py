"""사연 퀘스트 도트 시트 2장(2026-12-26 사용자 제공, 1152×864, 투명 배경)을 게임 규격으로 자름.
A = 고지·피난(김 상사·피난민 어머니·학도병, 참호·태극기·전화선·아이콘), B = 설원·구호(간호병·남매·노인, 모닥불·유빙·유품).
초상화: 머리·어깨 52×52(대사 상자 1:1), 얼굴마다 32색, 알파 이진 → <assets>/portraits/Q??.png
인물·소품: 시트 크기의 0.6배(사람 키 ≈ 60px = 캐릭터 몸체), 손에 드는 것 0.45배, 그림마다 32색 → <assets>/sprites/q_*.png
피가 보이는 그림(붕대에 밴 얼굴 2장·쓰러진 병사·응급 처치 장면·벽에 기댄 병사)·수혈 팩·방사능 표지는 쓰지 않음(PRD §1).
시트의 생성기 표시(회색 네 갈래 별)는 그 연결 영역을 지워서 뺌.
usage: python3 -I tools/art/quest_cut.py <A 시트> <B 시트> public/assets   (만든 크기 표를 JSON으로 출력)
"""
import sys, os, json, statistics
from PIL import Image

srcA, srcB, assets = sys.argv[1:4]
SHEETS = {'A': Image.open(srcA).convert('RGBA'), 'B': Image.open(srcB).convert('RGBA')}

FACES = [
    ('QK1', 'A', (3, 7, 117, 115)), ('QK2', 'A', (118, 7, 232, 115)), ('QK3', 'A', (233, 7, 347, 115)), ('QK4', 'A', (463, 7, 572, 115)),
    ('QM1', 'A', (588, 9, 678, 115)), ('QM2', 'A', (703, 9, 793, 115)), ('QM3', 'A', (819, 9, 909, 115)), ('QM4', 'A', (934, 9, 1024, 115)), ('QM5', 'A', (1049, 8, 1140, 115)),
    ('QS1', 'A', (7, 123, 109, 230)), ('QS2', 'A', (122, 123, 224, 230)), ('QS3', 'A', (234, 123, 340, 230)), ('QS4', 'A', (352, 123, 455, 230)),
    ('QN1', 'B', (14, 7, 113, 115)), ('QN2', 'B', (130, 7, 228, 115)), ('QN3', 'B', (237, 7, 347, 115)), ('QN4', 'B', (476, 7, 573, 115)),
    ('QG1', 'B', (593, 12, 681, 115)), ('QG2', 'B', (708, 12, 796, 115)), ('QG3', 'B', (818, 12, 912, 115)), ('QG4', 'B', (937, 14, 1023, 115)), ('QG5', 'B', (1050, 17, 1141, 115)),
    ('QO1', 'B', (8, 123, 114, 230)), ('QO2', 'B', (123, 123, 229, 230)), ('QO3', 'B', (239, 123, 345, 230)), ('QO4', 'B', (353, 131, 461, 230)),
    ('QB1', 'B', (594, 129, 673, 230)), ('QB2', 'B', (707, 129, 789, 230)), ('QB3', 'B', (822, 135, 902, 230)),
]
P, H, I = 0.6, 0.45, 0.5
# (이름, 시트, 상자, 배율, 옵션) — drop = 이 점이 든 연결 영역을 지움, nosnow = 흰 눈 픽셀 지움, nogray = 회색 별 픽셀 지움
# base = 아래쪽 이 비율 안의 눈 바닥(푸른 흰색)만 지움: 움직이거나 눈 없는 지역에도 서는 사람·짐(눈밭이면 게임이 눈 데칼을 따로 깖)
SPRITES = [
    ('q_kim_stand', 'A', (34, 239, 80, 341), P, {}), ('q_kim_salute', 'A', (371, 239, 426, 341), P, {}), ('q_kim_scope', 'A', (488, 258, 551, 340), P, {}),
    ('q_mom_cry', 'A', (603, 376, 663, 455), P, {}), ('q_mom_pray', 'A', (260, 373, 322, 455), P, {}), ('q_mom_baby', 'A', (382, 356, 430, 456), P, {}),
    ('q_stu_phone', 'A', (355, 471, 451, 571), P, {}), ('q_stu_guard', 'A', (471, 484, 569, 572), P, {}),
    ('q_basket', 'A', (713, 486, 784, 558), P, {}), ('q_baby', 'A', (837, 485, 891, 557), H, {}),
    ('q_sandbag', 'A', (122, 612, 222, 661), P, {}), ('q_bunker', 'A', (235, 603, 339, 673), P, {}), ('q_dugout', 'A', (695, 716, 800, 792), P, {}),
    ('q_flag', 'A', (11, 694, 106, 800), P, {}), ('q_phone', 'A', (144, 698, 206, 746), P, {}),
    ('q_wire_cut', 'A', (467, 707, 568, 736), P, {}), ('q_wire_ok', 'A', (583, 707, 683, 736), P, {}), ('q_crate', 'A', (122, 756, 167, 800), P, {}),
    ('q_memorial', 'A', (935, 699, 1021, 796), P, {'drop': (1014, 745)}), ('q_letter', 'A', (1048, 755, 1140, 800), H, {}),
    ('q_mark', 'A', (21, 814, 35, 856), I, {}), ('q_mark_ret', 'A', (130, 813, 157, 856), I, {}), ('q_sp', 'A', (645, 815, 679, 857), P, {}),
    ('q_nurse', 'B', (10, 238, 82, 329), P, {'base': 0.16}), ('q_stretcher', 'B', (693, 239, 860, 329), P, {'base': 0.16}),
    ('q_girl_cry', 'B', (834, 353, 896, 428), P, {'base': 0.22}), ('q_girl_hug', 'B', (596, 352, 669, 427), P, {'base': 0.22}), ('q_siblings', 'B', (709, 444, 786, 535), P, {'base': 0.4}),
    ('q_boy_cold', 'B', (366, 466, 439, 534), P, {'base': 0.34}), ('q_old_stand', 'B', (10, 445, 89, 536), P, {'base': 0.16}), ('q_old_walk', 'B', (126, 445, 205, 536), P, {'base': 0.16}),
    ('q_minesign', 'B', (714, 551, 868, 625), I, {}), ('q_mine', 'B', (934, 592, 980, 616), P, {'nosnow': True}),
    ('q_jige', 'B', (18, 635, 98, 720), P, {'base': 0.26}), ('q_medkit', 'B', (605, 660, 682, 713), P, {}), ('q_fire', 'B', (924, 635, 1015, 715), P, {}),
    ('q_blanket', 'B', (1030, 654, 1143, 709), P, {}), ('q_ice', 'B', (7, 736, 113, 802), P, {}), ('q_bridge', 'B', (124, 735, 283, 797), P, {}),
    ('q_cave', 'B', (295, 724, 455, 802), P, {}), ('q_ruinwall', 'B', (456, 552, 693, 625), P, {}),
    ('q_bundle', 'B', (584, 739, 668, 796), H, {'base': 0.42}), ('q_photo', 'B', (777, 732, 852, 797), H, {}), ('q_watch', 'B', (870, 732, 917, 795), H, {}),
    ('q_shoes', 'B', (935, 720, 1027, 797), H, {'drop': (1015, 738)}), ('q_canteen', 'B', (1028, 720, 1068, 797), H, {'nogray': 752}), ('q_tag', 'B', (1090, 733, 1141, 795), H, {}),
    ('q_snow', 'B', (871, 811, 913, 859), 0.4, {}), ('q_steps', 'B', (931, 812, 971, 858), 0.4, {}),
]


def crop(sheet, box):
    x0, y0, x1, y1 = box
    return SHEETS[sheet].crop((x0, y0, x1 + 1, y1 + 1))


def drop_component(c, pt):
    """pt(자른 그림 안 좌표)가 든 불투명 연결 영역을 투명하게"""
    w, h = c.size; px = c.load(); x, y = pt
    if not (0 <= x < w and 0 <= y < h) or px[x, y][3] <= 20: return 0
    st = [(x, y)]; seen = {(x, y)}; n = 0
    while st:
        cx, cy = st.pop(); px[cx, cy] = (0, 0, 0, 0); n += 1
        for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
            if 0 <= nx < w and 0 <= ny < h and (nx, ny) not in seen and px[nx, ny][3] > 20:
                seen.add((nx, ny)); st.append((nx, ny))
    return n


def filt(c, fn):
    px = c.load(); w, h = c.size; n = 0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a > 0 and fn(x, y, r, g, b):
                px[x, y] = (0, 0, 0, 0); n += 1
    return n


def trim(c):
    bb = c.split()[3].point(lambda v: 255 if v > 20 else 0).getbbox()
    return c.crop(bb) if bb else c


def resize_pm(c, size):
    return c.convert('RGBa').resize(size, Image.BOX).convert('RGBA')


def harden(img, thr):
    r, g, b, al = img.split()
    return Image.merge('RGBA', (r, g, b, al.point(lambda v: 255 if v >= thr else 0)))


def quantize(img, n):
    al = img.split()[3]; px = img.load(); w, h = img.size
    pts = [px[x, y][:3] for y in range(h) for x in range(w) if px[x, y][3] >= 200]
    if not pts: return img
    strip = Image.new('RGB', (len(pts), 1)); strip.putdata(pts)
    pal = strip.quantize(colors=min(n, len(set(pts))), method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    q = img.convert('RGB').quantize(palette=pal, dither=Image.Dither.NONE).convert('RGB')
    q.putalpha(al)
    return Image.composite(q, Image.new('RGBA', img.size, (0, 0, 0, 0)), al)


def head_crop(c, k):
    w, h = c.size; al = c.split()[3].load()
    xs = [x for y in range(int(h * 0.05), int(h * 0.35)) for x in range(w) if al[x, y] > 128]
    hx = statistics.median(xs) if xs else w / 2
    S = round(h * k); x0 = round(hx - S / 2)
    if S <= w: x0 = max(0, min(w - S, x0))
    o = Image.new('RGBA', (S, S), (0, 0, 0, 0)); o.paste(c, (-x0, round(S * 0.03)))
    return o


os.makedirs(assets + '/portraits', exist_ok=True); os.makedirs(assets + '/sprites', exist_ok=True)
for name, sh, box in FACES:
    c = trim(crop(sh, box))
    p = quantize(harden(resize_pm(head_crop(c, 0.8), (52, 52)), 128), 32)
    p.save(f'{assets}/portraits/{name}.png')
sizes = {}
for name, sh, box, k, opt in SPRITES:
    c = crop(sh, box)
    if 'drop' in opt: drop_component(c, (opt['drop'][0] - box[0], opt['drop'][1] - box[1]))
    if 'base' in opt:
        top = c.height * (1 - opt['base'])
        filt(c, lambda x, y, r, g, b: y >= top and ((b > r + 6 and (r + g + b) / 3 > 118 and b > g) or ((r + g + b) / 3 > 205 and b >= r - 6)))
    if opt.get('nosnow'): filt(c, lambda x, y, r, g, b: (r + g + b) / 3 > 170 and b >= r - 4)
    if 'nogray' in opt:
        lim = opt['nogray'] - box[1]
        filt(c, lambda x, y, r, g, b: y < lim and max(r, g, b) - min(r, g, b) < 12 and 95 < r < 165)
    c = trim(c)
    w, h = max(1, round(c.width * k)), max(1, round(c.height * k))
    o = quantize(harden(resize_pm(c, (w, h)), 128), 32)
    o = trim(o)
    o.save(f'{assets}/sprites/{name}.png'); sizes[name] = [o.width, o.height]
print(json.dumps(sizes))
