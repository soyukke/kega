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


# Lit plates: Godot's StandardMaterial3D in a DirectionalLight, a colored ambient light and the sky's reflection, against
# kega's meshes with the same values. The camera is perspective (kega has no other) at EYE looking at -z with a vertical
# fov of 90 degrees. Each plate's normal leans from the direction to the eye by its angle, toward up.
EYE = 3.6
PLATE_COLUMNS = [(0.58, 0.35, 0xA8C890), (0.58, 0.5, 0xB89A78), (1.0, 0.35, 0x90A8C8), (1.0, 0.5, 0xC4C0B8)]
PLATE_ROWS = [(0.0, 1.6, 1.2, 2.0), (75.0, 1.6, 2.2, 0.25), (86.0, 1.5, 2.8, -1.75)]


def unit(v):
    n = math.sqrt(sum(c * c for c in v))
    return [c / n for c in v]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def plates():
    out = []
    for angle, width, height, y in PLATE_ROWS:
        for i, (rough, specular, color) in enumerate(PLATE_COLUMNS):
            x = -4.2 + 2.8 * i
            v = unit([-x, -y, EYE])
            up = [0.0, 1.0, 0.0]
            side = unit([up[k] - v[1] * v[k] for k in range(3)])
            a = math.radians(angle)
            n = unit([math.cos(a) * v[k] + math.sin(a) * side[k] for k in range(3)])
            e1 = unit(cross(up, n))
            e2 = cross(n, e1)
            basis = [[round(e1[k] * width * 100000), round(e2[k] * height * 100000), round(n[k] * 100000)] for k in range(3)]
            columns = [[basis[k][c] / 100000 for k in range(3)] for c in range(3)]
            corner = [round((p - columns[0][k] / 2 - columns[1][k] / 2) * 1000) for k, p in enumerate([x, y, 0.0])]
            center = [corner[k] / 1000 + columns[0][k] / 2 + columns[1][k] / 2 for k in range(3)]
            out.append({"corner": corner, "basis": basis, "center": center, "columns": columns, "color": color, "rough": rough, "specular": specular})
    return out


# One lit case: the sun (Godot's DirectionalLight3D: color, energy, specular and the direction toward it, kept out of the
# sky), the ambient light (Godot's ambient source Color: color and energy), the sky and its reflection, and the tonemap
# (ACES with white and exposure). Godot's ProceduralSkyMaterial blends its colors in sRGB with other curves than kega's sky,
# so the sky is either kega's sky written as a Godot sky shader ("kega") or a ProceduralSkyMaterial of one color
# ("procedural").
SUN = {"color": 0xFFF2DC, "energy": 1.2, "specular": 0.5, "elevation": 48.0, "azimuth": 328.0}
KEGA_SKY = {"zenith": [0.10, 0.24, 0.55], "horizon": [0.62, 0.66, 0.72], "ground": [0.20, 0.17, 0.13], "curve": 0.55}
LIT_PLAIN = {"sun": SUN, "ambient": 0x6F86A0, "ambient_energy": 1.0, "sky": {"kega": KEGA_SKY}, "reflect": True, "white": 1.0, "exposure": 1.0}
LIT_CASES = [
    ("lit", {}),
    ("lit_dim", {"ambient": 0x2A2F38, "ambient_energy": 0.8, "white": 1.5, "exposure": 1.3}),
    ("lit_procedural", {"sky": {"procedural": 0x9DB2C8}, "exposure": 1.1}),
]


def lit_case(name):
    return {**LIT_PLAIN, **dict(LIT_CASES)[name]}


def godot_linear(c):
    return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878)


def sky_colors(sky):
    if "kega" in sky:
        k = sky["kega"]
        return k["zenith"], k["horizon"], k["ground"], k["curve"]
    rgb = [godot_linear(((sky["procedural"] >> shift) & 255) / 255) for shift in (16, 8, 0)]
    return rgb, rgb, rgb, 1.0


def godot_sky(sky):
    """The sky for main.gd: a ProceduralSkyMaterial of one color, or kega's sky (Mac's sky_color without the sun's glow and
    clouds) as a sky shader. Compatibility turns the sky's COLOR into light with the cubic curve, so the shader gives the
    inverse of it."""
    if "procedural" in sky:
        c = sky["procedural"]
        return {"top": c, "horizon": c, "curve": 0.15, "bottom": c, "ground_horizon": c, "ground_curve": 0.02}
    zenith, horizon, ground, curve = sky_colors(sky)
    vec = lambda v: "vec3(" + ", ".join(repr(float(x)) for x in v) + ")"
    return {"code": f"""shader_type sky;
vec3 encode(vec3 v) {{
	vec3 c = pow(max(v, vec3(0.0)), vec3(1.0 / 2.4));
	for (int i = 0; i < 8; i++) {{
		vec3 f = c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878) - v;
		vec3 d = c * (c * 0.915918033 + 1.364342222) + 0.012522878;
		c -= f / d;
	}}
	return c;
}}
void sky() {{
	float up = clamp(EYEDIR.y, -1.0, 1.0);
	vec3 color = up > 0.0 ? mix({vec(horizon)}, {vec(zenith)}, pow(up, {float(curve)!r})) : mix({vec(horizon)}, {vec(ground)}, pow(-up, 0.4));
	COLOR = encode(color);
}}
"""}


# A field: Godot's ProceduralSkyMaterial, a colored ambient light, ACES, adjustments, glow with bloom, exponential fog, a
# DirectionalLight3D (shadows on: Compatibility draws it in its own pass) over a rough ground seen at a grazing angle. Colors
# that kega keeps in 8 bits are given in 8 bits. The camera's near and far are kega's. Godot's DirectionalLight3D has a
# light_specular of 1 (kega's sun_specular 1).
FIELD_PLAIN = {
    "field": True,
    "sky_top": [0.33, 0.57, 0.72],
    "sky_horizon": [0.79, 0.87, 0.81],
    "sky_curve": 0.15,
    "ground_horizon": [0.62, 0.55, 0.45],
    "ground_bottom": [0.2, 0.25, 0.2],
    "ground_curve": 0.02,
    "ambient": 0xADC2D4,
    "ambient_energy": 0.55,
    "exposure": 1.0,
    "white": 1.0,
    "adjust": True,
    "saturation": 1.05,
    "contrast": 1.02,
    "glow": True,
    "intensity": 0.9,
    "bloom": 0.05,
    "threshold": 0.95,
    "fog": True,
    "fog_density": 0.00004,
    "fog_color": 0xB8D1BA,
    "sun_rotation": [-52.0, -35.0, 0.0],
    "sun_color": 0xFFEDD1,
    "sun_energy": 0.95,
    "shadow": True,
    "ground_size": [400000.0, 120000.0],
    "ground_color": 0x4A6E40,
    "ground_rough": 1.0,
    "eye": [0.0, 20.0, 0.0],
    "target": [0.0, 0.0, -100.0],
    "fov": 75.0,
    "near": 0.1,
    "far": 1500.0,
    "limit": 1,
}
# With glow or adjustments, Compatibility keeps the 3D picture in 10 bits before the tonemap (with glow at a quarter: one
# step moves the screen about 2 levels), so a boundary between steps that kega places a pixel off differs by 2 (Windows'
# WARP rounds some boundaries of the adjustments' case its own way); kega's reflection of the rough ground (rings that
# stand for Godot's filtered sky cubemap) is also 1 to 13% off (#156). Those cases allow 2.
BARE = {"adjust": False, "glow": False, "fog": False}
FIELD_CASES = [
    ("field", {"limit": 2}),
    ("field_red", {"ground_color": 0xFF0000, "limit": 2}),
    ("field_bare", {**BARE}),
    ("field_bare_unshadowed", {**BARE, "shadow": False}),
    ("field_adjust", {**BARE, "adjust": True, "limit": 2}),
    ("field_fog", {**BARE, "fog": True}),
]


def field_case(name):
    return {**FIELD_PLAIN, **dict(FIELD_CASES)[name]}
