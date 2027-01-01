import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "render_mixed"))
import assets

CELLS = 24
PIXELS = 64


def grid(bump):
    points, normals, uvs, order = [], [], [], []
    for row in range(CELLS + 1):
        v = row / CELLS
        y = v * 2.0 - 1.0
        for column in range(CELLS + 1):
            u = column / CELLS
            x = u * 2.0 - 1.0
            a = 1.0 - x * x
            b = 1.0 - y * y
            lean = 1.0 + 0.5 * x
            dx = bump * b * (0.5 * a - 2.0 * x * lean)
            dy = bump * a * lean * -2.0 * y
            size = math.sqrt(dx * dx + dy * dy + 1.0)
            points += [x, y, bump * a * b * lean]
            normals += [-dx / size, -dy / size, 1.0 / size]
            uvs += [u * 3.0 - 0.5, v * 2.5 - 0.75]
    for row in range(CELLS):
        for column in range(CELLS):
            a = row * (CELLS + 1) + column
            c = a + CELLS + 1
            order += [a, a + 1, c + 1, a, c + 1, c]
    return points, normals, uvs, order


def paint(x, y):
    if x < 20 and y < 12:
        return (250, 60, 40, 255)
    shade = 70 if (x // 8 + y // 8) % 2 else 0
    return (90 + x * 2 - shade // 2, 200 - y * 2, 120 + shade, 255)


def lace(x, y):
    far = math.hypot(x % 32 - 15.5, y % 32 - 15.5)
    return (*paint(x, y)[:3], max(0, min(255, int(128 + (far - 9.0) * 60))))


def frost(x, y):
    return (*paint(x, y)[:3], 110 + x * 2)


def bumps(x, y):
    return (128 + int(70 * math.sin(x * math.tau / 16)), 128 + int(70 * math.cos(y * math.tau / 32)), 215, 255)


def surface(x, y):
    return (255 - (x * y) % 150, 60 + (x // 16 + y // 8) % 2 * 150, 255 if y % 16 < 8 else 30, 255)


def stones(x, y):
    far = math.hypot(x % 32 - 15.5, y % 32 - 15.5)
    return (255, 190, max(0, min(255, int(330 - far * 22))), 255)


def lamps(x, y):
    return (255, 200, 90, 255) if x % 32 < 7 and y % 32 < 7 else (0, 0, 0, 255)


DRAWN = {}


def picture(draw):
    if draw not in DRAWN:
        DRAWN[draw] = assets.picture(PIXELS, draw)
    return DRAWN[draw]


def look(name, color, metal, rough, **more):
    one = assets.material(name, color, metal, rough)
    one["pbrMetallicRoughness"].update({key: more.pop(key) for key in ("baseColorTexture", "metallicRoughnessTexture") if key in more})
    return {**one, **more}


def rich(name, **more):
    return look(
        name, (0.95, 0.9, 0.82), 0.8, 0.9,
        baseColorTexture={"index": 0},
        metallicRoughnessTexture={"index": 1},
        normalTexture={"index": 2, "scale": 0.8},
        occlusionTexture={"index": 1, "strength": 0.7},
        emissiveTexture={"index": 3},
        emissiveFactor=[1.0, 0.75, 0.4],
        **more,
    )


def woven(name, color):
    return look(
        name, color, 0.1, 0.8,
        baseColorTexture={"index": 0},
        metallicRoughnessTexture={"index": 1},
        normalTexture={"index": 2, "scale": 1.0},
        alphaMode="MASK",
        alphaCutoff=0.5,
        doubleSided=True,
        extensions={"KHR_materials_diffuse_transmission": {"diffuseTransmissionFactor": 0.45}},
    )


def paved(name, **extras):
    return look(
        name, (0.9, 0.88, 0.84), 0.0, 0.9,
        baseColorTexture={"index": 0},
        metallicRoughnessTexture={"index": 1},
        normalTexture={"index": 2, "scale": 0.6},
        extras=extras,
    )


def thin(name, **more):
    return look(name, (1.0, 1.0, 1.0), 0.0, 0.6, baseColorTexture={"index": 0}, alphaMode="MASK", alphaCutoff=0.5, **more)


def sheet(material, pictures, bump, extensions=(), dress=None):
    out = assets.Builder()
    points, normals, uvs, order = grid(bump)
    shape = {
        "attributes": {"POSITION": out.add(points, "f", "VEC3", True), "NORMAL": out.add(normals, "f", "VEC3"), "TEXCOORD_0": out.add(uvs, "f", "VEC2")},
        "indices": out.add(order, "I", "SCALAR"),
        "material": 0,
    }
    if dress:
        dress(out, shape["attributes"], len(points) // 3, uvs)
    return out.finish([{"primitives": [shape]}], [material], [picture(draw) for draw in pictures], extensions=extensions)


def odd():
    def dress(out, attributes, count, uvs):
        attributes["COLOR_0"] = out.add([0.3, 0.9, 0.4, 1.0] * count, "f", "VEC4")
        attributes["TANGENT"] = out.add([1.0, 0.0, 0.0, 1.0] * count, "f", "VEC4")
        attributes["TEXCOORD_1"] = out.add([value * 0.5 for value in uvs], "f", "VEC2")

    shift = {"KHR_texture_transform": {"offset": [0.3, 0.1], "scale": [2.0, 1.5]}}
    one = rich("odd")
    one["normalTexture"]["texCoord"] = 1
    one["occlusionTexture"]["texCoord"] = 1
    one["pbrMetallicRoughness"]["baseColorTexture"]["extensions"] = shift
    one["emissiveTexture"]["extensions"] = shift
    return sheet(one, [paint, surface, bumps, lamps], 0.5, ["KHR_texture_transform"], dress)


def clamped(data):
    size = int.from_bytes(data[12:16], "little")
    doc = assets.json.loads(data[20:20 + size])
    doc["samplers"] = [{"wrapS": 33071, "wrapT": 33648}]
    for texture in doc["textures"]:
        texture["sampler"] = 0
    return assets.pack_glb(doc, data[28 + size:])


def write(folder):
    folder.mkdir(parents=True)
    leaf = ["KHR_materials_diffuse_transmission"]
    parts = {
        "full": sheet(rich("full"), [paint, surface, bumps, lamps], 0.5),
        "holes": sheet(woven("holes", (0.95, 0.9, 0.9)), [lace, surface, bumps], 0.5, leaf),
        "relief": sheet(paved("relief", relief=0.12, walls=0.5, shadow=False), [paint, stones, bumps], 0.5),
        "glass": sheet(look("glass", (0.8, 0.95, 1.0), 0.0, 0.2, baseColorTexture={"index": 0}, alphaMode="BLEND"), [frost], 0.5),
        "front": sheet(thin("front"), [lace], 0.5),
        "both": sheet(thin("both", doubleSided=True), [lace], 0.5),
        "odd": clamped(odd()),
        "cloth": sheet(woven("cloth", (0.9, 0.95, 0.8)), [lace, surface, bumps], 0.0, leaf),
        "stone": sheet(paved("stone", relief=0.1), [paint, stones, bumps], 0.0),
    }
    for name, data in parts.items():
        (folder / f"{name}.glb").write_bytes(data)
