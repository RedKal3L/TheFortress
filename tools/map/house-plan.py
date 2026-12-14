#!/usr/bin/env python3
"""The Fortress house plan: one source of truth for the Map's rooms, walls and doors.

usage (from the repo root):  python3 tools/map/house-plan.py && bun tools/map/plan-still.ts
Edit ROOMS / DOORS / WINDOWS below (sketch pixels, the numbers from the floor-plan drawing), run it,
and it rewrites: server/modules/map/plan.ts, client/src/wall/map/plan-ink.ts,
client/public/map/plan/f1.svg, f2.svg, plan/rooms/<id>.svg, flat-f1/f2.webp, ink-f1/f2.webp, rooms/<id>.webp.
Needs Pillow and Playwright (Chromium) to paint the etched ink picture.
"""
import json, os, re, subprocess, sys, tempfile
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
INK = '#3a2213'
PARCH = '#e9dcc0'
K = 0.82                      # sketch px -> canvas px
OX, OY = 134 - 65 * K, 224 + 85 * K   # house box 134..934 across, 224..843 down (canvas 1067)

# id: (x1, y1, x2, y2, label, outdoors)   sketch pixels
ROOMS = {
  'patio':    (65, 45, 245, 115, 'Patio', True),
  'kitchen':  (65, 115, 245, 360, 'Kitchen', False),
  'kitchen2': (65, 360, 245, 395, 'Second Kitchen', False),
  'garage':   (65, 395, 245, 545, 'Garage', False),
  'sunroom':  (480, 115, 695, 290, 'Sunroom', False),
  'utilities':(245, 290, 385, 390, 'Utilities', False),
  'passage':  (245, 390, 385, 425, 'Back Hall', False),
  'office':   (245, 425, 385, 565, 'Office', False),
  'living':   (385, 290, 690, 565, 'Living Room', False),
  'toy':      (690, 290, 860, 390, 'Toy Room', False),
  'closets':  (860, 290, 900, 390, 'Closets', False),
  'bedroom':  (900, 285, 1040, 430, 'Bedroom', False),
  'foyer':    (690, 425, 810, 565, 'Foyer', False),
  'closet':   (810, 425, 865, 540, 'Closet', False),
  'hallway':  (865, 425, 900, 540, 'Hallway', False),
  'hall-top': (690, 390, 900, 425, 'Hallway', False),
  'hallbath': (900, 430, 1035, 490, 'Hall Bath', False),
  'masterbath':(900, 490, 1035, 540, 'Master Bath', False),
  'master':   (810, 540, 1035, 670, 'Master Bedroom', False),
  'porch':    (650, 565, 810, 605, 'Front Porch', True),
}
POOL = (450, -85, 725, 112)           # drawn as a rounded rectangle (an oval-ish pool)
# door openings: (x1, y1, x2, y2) in sketch px, a wall section left open
DOORS = [
  (130,115,190,115),   # kitchen <-> patio
  (150,360,190,360),   # kitchen <-> second kitchen
  (160,545,225,545),   # garage out (overhead door)
  (245,395,245,420),   # kitchen <-> back hall
  (385,395,385,420),   # back hall <-> living room
  (690,395,690,420),   # living room <-> hallway
  (770,390,820,390),   # toy room <-> hallway
  (900,402,900,428),   # bedroom <-> hallway
  (900,445,900,475),   # hall bath <-> hallway
  (868,540,898,540),   # master bedroom <-> hallway
  (940,540,980,540),   # master bath <-> master bedroom
  (630,290,680,290),   # sunroom <-> living room
  (570,115,610,115),   # sunroom <-> pool
  (690,480,690,540),   # foyer <-> living room
  (720,565,770,565),   # foyer <-> front porch (front door)
  (385,480,385,540),   # office <-> living room
  (300,425,350,425),   # office <-> back hall
  (865,440,865,470),   # closet <-> hallway
  (860,320,860,355),   # closets <-> toy room
]
HOUSE_NAMES = {}  # reserved

def cx(x): return round(x * K + OX, 1)
def cy(y): return round(y * K + OY, 1)
def num(v): return int(v) if float(v).is_integer() else v

# ---------- walls: perimeter edges, de-duplicated, cut by doors
def edges():
    out = {}
    for rid, (a, b, c, d, *_r) in ROOMS.items():
        for e in (((a, b), (c, b)), ((c, b), (c, d)), ((a, d), (c, d)), ((a, b), (a, d))):
            out.setdefault(e, []).append(rid)
    return out
def split_walls():
    h, v = {}, {}   # h[y] -> list of (x1,x2); v[x] -> list of (y1,y2)
    for ((x1, y1), (x2, y2)), _ in edges().items():
        (h.setdefault(y1, []) if y1 == y2 else v.setdefault(x1, [])).append((x1, x2) if y1 == y2 else (y1, y2))
    def union(iv):
        iv = sorted(iv); res = []
        for s, e in iv:
            if res and s <= res[-1][1]: res[-1] = (res[-1][0], max(res[-1][1], e))
            else: res.append((s, e))
        return res
    def cut(iv, gaps):
        res = []
        for s, e in iv:
            cur = [(s, e)]
            for g1, g2 in gaps:
                nxt = []
                for a, b in cur:
                    if g2 <= a or g1 >= b: nxt.append((a, b)); continue
                    if g1 > a: nxt.append((a, g1))
                    if g2 < b: nxt.append((g2, b))
                cur = nxt
            res += cur
        return res
    walls = []
    for y, iv in sorted(h.items()):
        gaps = [(min(g[0], g[2]), max(g[0], g[2])) for g in DOORS if g[1] == g[3] == y]
        for s, e in cut(union(iv), gaps): walls.append(((s, y), (e, y)))
    for x, iv in sorted(v.items()):
        gaps = [(min(g[1], g[3]), max(g[1], g[3])) for g in DOORS if g[0] == g[2] == x]
        for s, e in cut(union(iv), gaps): walls.append(((x, s), (x, e)))
    return [w for w in walls if w[1][0] - w[0][0] + w[1][1] - w[0][1] > 6]
WALLS = split_walls()

shapes = []   # PLAN_INK floor 1
def wall_id(i, p): return f'f1-wall-{i:02d}'
for i, (p, q) in enumerate(WALLS):
    x1, y1, x2, y2 = cx(p[0]), cy(p[1]), cx(q[0]), cy(q[1])
    shapes.append({"tag": "path", "d": f"M{num(x1)} {num(y1)}L{num(x2)} {num(y2)}", "tone": "wall", "w": 5, "cap": "square",
                   "wall": wall_id(i, p), "main": True, "at": min(y1, y2) if False else round(min(x1, x2) + min(y1, y2) * 0.2)})
px1, py1, px2, py2 = cx(POOL[0]), cy(POOL[1]), cx(POOL[2]), cy(POOL[3])
shapes.append({"tag": "rect", "x": px1, "y": py1, "width": round(px2 - px1, 1), "height": round(py2 - py1, 1), "rx": 78, "ry": 78,
               "tone": "wall", "w": 5, "wall": "f1-pool", "main": True, "at": round(py1)})
# a few windows on the outside walls so the house is not only walls: short, thin double strokes
WINDOWS = [(130,45,170,45,'h'), (500,115,540,115,'h')]   # placeholder, refined later
# door swings: a quarter arc on each opening, drawn thin
def swing(g):
    x1, y1, x2, y2 = g
    if y1 == y2:   # horizontal wall opening
        r = (x2 - x1)
        return f"M{cx(x1)} {cy(y1)}A{round(r*K,1)} {round(r*K,1)} 0 0 1 {cx(x1 + r)} {cy(y1 + r)}"
    r = (y2 - y1)
    return f"M{cx(x1)} {cy(y1)}A{round(r*K,1)} {round(r*K,1)} 0 0 0 {cx(x1 + r)} {cy(y1 + r)}"
for i, g in enumerate(DOORS):
    s = {"tag": "path", "d": swing(g), "tone": "window", "w": 2, "cap": "round", "at": 0}
    s["at"] = round(min(cx(g[0]), cx(g[2])) + min(cy(g[1]), cy(g[3])) * 0.2)
    shapes.append(s)
shapes.sort(key=lambda s: s["at"])

# ---------- rooms for plan.ts
rooms = {}
def room_geom(rid, a, b, c, d):
    x1, y1, x2, y2 = cx(a), cy(b), cx(c), cy(d)
    return {"floor": 1,
            "polygon": [{"x": x1, "y": y1}, {"x": x2, "y": y1}, {"x": x2, "y": y2}, {"x": x1, "y": y2}],
            "center": {"x": round((x1 + x2) / 2, 1), "y": round((y1 + y2) / 2, 1)},
            "crop": {"x": x1, "y": y1, "w": round(x2 - x1, 1), "h": round(y2 - y1, 1)}}
for rid, (a, b, c, d, label, out) in ROOMS.items(): rooms[rid] = room_geom(rid, a, b, c, d)
rooms['pool'] = room_geom('pool', *POOL)
# the hallway is L-shaped: its polygon follows the bend (the label sits in the long arm)
rooms['hallway']["polygon"] = [{"x": cx(690), "y": cy(390)}, {"x": cx(900), "y": cy(390)}, {"x": cx(900), "y": cy(540)},
                               {"x": cx(865), "y": cy(540)}, {"x": cx(865), "y": cy(425)}, {"x": cx(690), "y": cy(425)}]
rooms['hallway']["crop"] = {"x": cx(690), "y": cy(390), "w": round(210 * K, 1), "h": round(150 * K, 1)}
rooms['hallway']["center"] = {"x": cx(800), "y": cy(407)}
del rooms['hall-top']        # one hallway, not two (the long arm is part of the L)
ROOMS_LABEL = {rid: v[4] for rid, v in ROOMS.items() if rid != 'hall-top'}
ROOMS_LABEL['pool'] = 'Pool'
OUTDOOR = [rid for rid, v in ROOMS.items() if v[5]] + ['pool']

def write(path, text):
    p = os.path.join(ROOT, path); os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w').write(text)

plan = {"canvas": {"width": 1067, "height": 1067, "scale": 40, "minX": -13.35, "minZ": -13.35},
        "floors": {"1": {"image": "/map/flat-f1.webp"}, "2": {"image": "/map/flat-f2.webp"}},
        "rooms": rooms,
        # the sample house's furniture, openings and stairs are gone; the Map code still reads these keys
        "openings": {"1": [], "2": []}, "stairOpening": {"1": [], "2": []}, "furniture": {"1": [], "2": []},
        "sourceRoomMap": {"1": {}, "2": {}},
        "garage": {"x": 0, "z": 0, "w": 0, "d": 0}, "porch": {"x": 0, "z": 0, "w": 0, "d": 0}}
write('server/modules/map/plan.ts', "/** Generated by tools/map/house-plan.py: the Fortress house, one story. Do not edit by hand. */\nexport const MAP_PLAN = "
      + json.dumps(plan, indent=2) + " as const;\n")

ink_lines = ",\n".join("    " + json.dumps(s, separators=(',', ':')) for s in shapes)
write('client/src/wall/map/plan-ink.ts', f'''/**
 * The plan ink for the wall's Map: every visible stroke of client/public/map/plan/f1.svg, so the floor
 * can draw them one by one. Generated by tools/map/house-plan.py (the Fortress house is one story,
 * so floor 2 is empty). Do not edit by hand.
 */
export type PlanInkTone = 'wall' | 'rail' | 'window' | 'furniture' | 'faint';
export type PlanInkShape = {{
  tag: 'path' | 'rect' | 'circle' | 'ellipse';
  d?: string; x?: number; y?: number; width?: number; height?: number;
  rx?: number; ry?: number; cx?: number; cy?: number; r?: number;
  transform?: string;
  tone: PlanInkTone;
  /** stroke-width in canvas units */
  w: number;
  fill?: true;
  cap?: string;
  wall?: string;
  main?: true;
  at: number;
}};

export const PLAN_INK: Record<1 | 2, readonly PlanInkShape[]> = {{
  1: [
{ink_lines},
  ],
  2: [],
}};
''')

def svg_walls(extra=''):
    parts = [f'<path data-wall="{s["wall"]}" d="{s["d"]}"/>' for s in shapes if s["tag"] == "path" and s.get("wall")]
    parts.append(f'<rect data-wall="f1-pool" x="{px1}" y="{py1}" width="{round(px2-px1,1)}" height="{round(py2-py1,1)}" rx="78" ry="78"/>')
    parts += [f'<path d="{s["d"]}" stroke-width="2" stroke-linecap="round"/>' for s in shapes if s["tone"] == "window"]
    return "\n".join(parts)
BODY = svg_walls()
f1 = f'<svg xmlns="http://www.w3.org/2000/svg" width="1067" height="1067" viewBox="0 0 1067 1067">\n<rect x="0" y="0" width="1067" height="1067" fill="{PARCH}"/>\n<g fill="none" stroke="{INK}" stroke-width="5" stroke-linecap="square">\n{BODY}\n</g>\n</svg>\n'
write('client/public/map/plan/f1.svg', f1)
write('client/public/map/plan/f2.svg', f'<svg xmlns="http://www.w3.org/2000/svg" width="1067" height="1067" viewBox="0 0 1067 1067">\n<rect x="0" y="0" width="1067" height="1067" fill="{PARCH}"/>\n</svg>\n')
for rid, g in rooms.items():
    c = g["crop"]
    write(f'client/public/map/plan/rooms/{rid}.svg',
          f'<svg xmlns="http://www.w3.org/2000/svg" width="{c["w"]}" height="{c["h"]}" viewBox="{c["x"]} {c["y"]} {c["w"]} {c["h"]}">\n'
          f'<rect x="0" y="0" width="1067" height="1067" fill="{PARCH}"/>\n<g fill="none" stroke="{INK}" stroke-width="5" stroke-linecap="square">\n{BODY}\n</g>\n</svg>\n')

# ---------- rooms.ts
labels = ", ".join(f"['{rid}', '{lab}']" for rid, lab in ROOMS_LABEL.items())
rooms_ts = open(os.path.join(ROOT, 'server/modules/map/rooms.ts')).read()
rooms_ts = re.sub(r"const ROOM_LABELS = \[.*?\] as const;", "const ROOM_LABELS = [\n  " + labels.replace("], [", "],\n  [") + ",\n] as const;", rooms_ts, flags=re.S)
rooms_ts = re.sub(r"floor: 1 \| 2;\n  cx", "floor: 1 | 2;\n  cx", rooms_ts)
write('server/modules/map/rooms.ts', rooms_ts)

# ---------- pictures: etched ink raster (2048, transparent) and a flat parchment version
def render(svg, out_png, transparent):
    html = f'<body style="margin:0;background:{"transparent" if transparent else PARCH}">{svg}</body>'
    with tempfile.NamedTemporaryFile('w', suffix='.html', delete=False) as f: f.write(html); path = f.name
    js = f"""const {{chromium}}=require('playwright');(async()=>{{const b=await chromium.launch();const p=await b.newPage({{viewport:{{width:2048,height:2048}}}});
await p.goto('file://{path}');await p.screenshot({{path:'{out_png}',omitBackground:{str(transparent).lower()}}});await b.close()}})()"""
    env = dict(os.environ, NODE_PATH=subprocess.check_output(['npm', 'root', '-g']).decode().strip())
    subprocess.check_call(['node', '-e', js], env=env)
wob = '<filter id="w" x="-2%" y="-2%" width="104%" height="104%"><feTurbulence type="fractalNoise" baseFrequency="0.022" numOctaves="2" seed="10" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="3.2" xChannelSelector="R" yChannelSelector="G"/></filter>'
ink_svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2048" viewBox="0 0 1067 1067"><defs>{wob}</defs>'
           f'<g filter="url(#w)" fill="{ "none" }" stroke="{INK}" stroke-width="6" stroke-linecap="square" stroke-opacity=".9">{BODY}</g></svg>')
tmp = tempfile.mkdtemp()
render(ink_svg, f'{tmp}/ink.png', True)
Image.open(f'{tmp}/ink.png').convert('RGBA').save(os.path.join(ROOT, 'client/public/map/ink-f1.webp'), 'WEBP', quality=88)
Image.new('RGBA', (2048, 2048), (0, 0, 0, 0)).save(os.path.join(ROOT, 'client/public/map/ink-f2.webp'), 'WEBP')
render(ink_svg, f'{tmp}/flat.png', False)
flat = Image.open(f'{tmp}/flat.png').convert('RGB')
flat.save(os.path.join(ROOT, 'client/public/map/flat-f1.webp'), 'WEBP', quality=85)
flat.save(os.path.join(ROOT, 'client/public/map/flat-f2.webp'), 'WEBP', quality=60)
sc = 2048 / 1067
os.makedirs(os.path.join(ROOT, 'client/public/map/rooms'), exist_ok=True)
for fn in os.listdir(os.path.join(ROOT, 'client/public/map/rooms')): os.remove(os.path.join(ROOT, 'client/public/map/rooms', fn))
for rid, g in rooms.items():
    c = g["crop"]
    flat.crop((int(c["x"] * sc), int(c["y"] * sc), int((c["x"] + c["w"]) * sc), int((c["y"] + c["h"]) * sc))).save(
        os.path.join(ROOT, f'client/public/map/rooms/{rid}.webp'), 'WEBP', quality=85)
print('walls', len(WALLS), 'shapes', len(shapes), 'rooms', len(rooms))
