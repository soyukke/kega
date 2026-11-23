"""The scenes and the cases shared by Godot (godot/main.gd) and kega (main.kizu): flat rectangles that give out a known light.

hard: sharp patches from dark to bright HDR colors (for the cases without glow).
soft: dim patches and bright blobs made of nested squares one pixel apart whose light rises smoothly. Godot's Compatibility
renderer reads the 3D picture with nearest sampling exactly on texel edges when it starts the glow, so how much a sharp bright
edge glows depends on a GPU's rounding; small steps keep that under one level. Forward+'s glow cases use it too (Godot sizes
its smaller glow levels by rounding up, so content near the screen's edges does not glow the same).
"""

import math

WIDTH = 1280
HEIGHT = 720
BACKGROUND = (0, WIDTH, 0, HEIGHT, 0, 0x303030, 1000)


def row(y0, y1, items):
    return [(40 + 100 * i, 140 + 100 * i, y0, y1, 1, color, glow) for i, (color, glow) in enumerate(items)]


def blob(cx, cy, half, color, peak):
    out = []
    for k in range(half):
        r = half - k
        t = (k + 1) / half
        out.append((cx - r, cx + r, cy - r, cy + r, k + 1, color, round(peak * (1 - math.cos(math.pi * t)) / 2)))
    return out


GRAYS = [(0x020202, 1000), (0x080808, 1000), (0x141414, 1000), (0x282828, 1000), (0x404040, 1000), (0x595959, 1000), (0x7C7C7C, 1000), (0xA0A0A0, 1000), (0xCBCBCB, 1000), (0xFFFFFF, 1000), (0xFFFFFF, 1600), (0xFFFFFF, 3000)]
COLORS = [(0xFF4D1A, 1000), (0x59E87C, 1000), (0x3E7CFF, 1000), (0xE8BC95, 1000), (0xFFBE30, 3400), (0x7CD1FF, 4000), (0xFFFFFF, 6000), (0xFF8C45, 12000), (0x26304F, 1000), (0xAA3DCB, 1000), (0xF2F27C, 1000), (0x000000, 1000)]
DIM = [(0x020202, 1000), (0x141414, 1000), (0x404040, 1000), (0x7C7C7C, 1000), (0x8A8A8A, 800), (0xFF4D1A, 250), (0x59E87C, 250), (0x3E7CFF, 300), (0xE8BC95, 300), (0x26304F, 1000), (0xAA3DCB, 500), (0xF2F27C, 250)]

SCENES = {
    "hard": [BACKGROUND] + row(40, 140, GRAYS) + row(180, 280, COLORS) + [
        (40 + 50 * i, 43 + 50 * i, 340, 660, 1, 0xFFBE30, 3400 * (i + 1)) for i in range(6)
    ] + [
        (440, 540, 460, 560, 1, 0xFFFFFF, 8000),
        (690, 692, 340, 660, 1, 0xFFFFFF, 20000),
        (840, 1040, 400, 620, 1, 0xBC9559, 1000),
        (920, 960, 490, 530, 2, 0xFFC07A, 2500),
    ],
    "soft": [BACKGROUND] + row(40, 140, DIM) + blob(300, 440, 150, 0xFFFFFF, 8000) + blob(760, 440, 120, 0xFFBE30, 3500) + blob(1100, 470, 90, 0x8FC8F5, 4000),
}

# Godot's environment for each case. blend: 0 soft light, 1 screen, 2 additive. levels: Godot's glow levels 1..7.
# Compatibility keeps the glow in 10 bit (x0.25), so one step of rounding there moves the screen by about 1.5 x intensity
# levels: its glow cases keep the intensity at 0.8 or below. Forward+'s glow reads the screen's edges its own way (kega's
# glow_style_godot matches it away from the edges), so its cases keep the glow off the edges: no bloom and no level of 1/32.
PLAIN = {"scene": "hard", "glow": False, "blend": 0, "threshold": 1.0, "scale": 2.0, "intensity": 0.8, "bloom": 0.0, "white": 1.0, "exposure": 1.0, "levels": [0, 0, 1, 0, 1, 0, 0]}
NO_GLOW = [
    ("plain", {}),
    ("white", {"white": 4.0, "exposure": 0.8}),
]
CASES = {
    "forward": NO_GLOW + [
        ("glow", {"scene": "soft", "glow": True}),
        ("screen", {"scene": "soft", "glow": True, "blend": 1, "threshold": 0.8, "intensity": 1.2, "white": 2.0, "exposure": 1.4, "levels": [0, 0, 1, 0.5, 0, 0, 0]}),
        ("additive", {"scene": "soft", "glow": True, "blend": 2, "threshold": 0.6, "scale": 1.0, "intensity": 1.5, "white": 6.0, "exposure": 1.1, "levels": [0.5, 0, 0.3, 0.4, 0, 0, 0]}),
    ],
    "compat": NO_GLOW + [
        ("glow", {"scene": "soft", "glow": True}),
        ("bloom", {"scene": "soft", "glow": True, "blend": 1, "bloom": 0.02, "threshold": 1.0, "intensity": 0.4, "white": 1.5, "exposure": 1.1}),
        ("steep", {"scene": "soft", "glow": True, "blend": 1, "threshold": 0.8, "scale": 1.5, "intensity": 0.5, "white": 2.0, "exposure": 1.25}),
    ],
}


def case(renderer, name):
    return {**PLAIN, **dict(CASES[renderer])[name]}


def linear(channel):
    c = channel / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def light(color, glow):
    return [linear((color >> shift) & 255) * glow / 1000.0 for shift in (16, 8, 0)]
