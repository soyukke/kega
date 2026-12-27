import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "render_mixed"))
import assets

RIGHT, LEFT, TOP, BOTTOM, FRONT, BACK = range(6)
QUARTER = math.sqrt(0.5)


class Model(assets.Builder):
    def __init__(self):
        super().__init__()
        self.meshes = []
        self.nodes = []
        self.looks = []
        self.pictures = []
        self.extensions = set()

    def paint(self, color, metal=0.0, rough=0.6, picture=None, surface=None, **more):
        look = {**assets.material(f"look{len(self.looks)}", color, metal, rough), **more}
        if picture is not None:
            look["pbrMetallicRoughness"]["baseColorTexture"] = {"index": picture}
        if surface is not None:
            look["pbrMetallicRoughness"]["metallicRoughnessTexture"] = {"index": surface}
        self.extensions |= set(more.get("extensions", {}))
        self.looks.append(look)
        return len(self.looks) - 1

    def draw(self, dot):
        self.pictures.append(assets.picture(32, dot))
        return len(self.pictures) - 1

    def box(self, look, size, middle=(0, 0, 0), faces=range(6), tint=None, bends=()):
        points, normals, uvs, order = [], [], [], []
        for face in faces:
            axis, sign = face // 2, 1 - face % 2 * 2
            u, v = (axis + 1) % 3, (axis + 2) % 3
            first = len(points) // 3
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                corner = [0, 0, 0]
                corner[axis], corner[u], corner[v] = sign, a * sign, b
                points += [middle[k] + corner[k] * size[k] / 2 for k in range(3)]
                normals += [sign if k == axis else 0 for k in range(3)]
                uvs += [(a + 1) / 2, (b + 1) / 2]
            order += [first, first + 1, first + 2, first, first + 2, first + 3]
        shape = {
            "attributes": {"POSITION": self.add(points, "f", "VEC3", True), "NORMAL": self.add(normals, "f", "VEC3"), "TEXCOORD_0": self.add(uvs, "f", "VEC2")},
            "indices": self.add(order, "I", "SCALAR"),
            "material": look,
        }
        if tint:
            shape["attributes"]["COLOR_0"] = self.add([*tint, 1.0] * (len(points) // 3), "f", "VEC4")
        mesh = {"primitives": [shape]}
        if bends:
            still = [0.0] * len(points)
            moves = [[v for k in range(0, len(points), 3) for v in bend(*points[k:k + 3])] for bend in bends]
            shape["targets"] = [{"POSITION": self.add(move, "f", "VEC3", True), "NORMAL": self.add(still, "f", "VEC3")} for move in moves]
            mesh["weights"] = [0.0] * len(bends)
        self.meshes.append(mesh)
        return self.node({"mesh": len(self.meshes) - 1})

    def node(self, place):
        self.nodes.append(place)
        return len(self.nodes) - 1

    def under(self, parent, *children, **place):
        self.nodes[parent].update(children=list(children), **place)
        return parent

    def pack(self, *roots):
        return self.finish(self.meshes, self.looks, self.pictures, self.nodes, list(roots), sorted(self.extensions))


def crate():
    m = Model()
    return m.pack(m.box(m.paint((0.9, 0.9, 0.9)), (1, 1, 1)))


def pair():
    m = Model()
    clay, steel = m.paint((0.9, 0.5, 0.3)), m.paint((0.3, 0.6, 0.9), 0.5, 0.3)
    return m.pack(
        m.box(clay, (1, 1, 1)),
        m.box(steel, (1, 0.5, 1), (0, 0.25, 0)),
        m.box(clay, (0.5, 1, 1), (0.25, 0, 0), tint=(0.2, 0.9, 0.3)),
    )


def shared():
    m = Model()
    plain, core = m.paint((0.95, 0.95, 0.95)), m.paint((0.7, 0.7, 0.2))
    tints = [(1, 0.2, 0.2), (0.2, 1, 0.2), (0.2, 0.2, 1), (1, 1, 0.2)]
    corners = [m.box(plain, (1, 0.5 if k % 2 else 1, 1), (k % 2 * 0.5 - 0.25, 0, k // 2 * 0.5 - 0.25), tint=tint) for k, tint in enumerate(tints)]
    return m.pack(*corners, m.box(core, (1, 1, 0.5)))


def nest():
    m = Model()
    plain, teal = m.paint((0.95, 0.95, 0.95)), m.paint((0.3, 0.7, 0.7), 0.2, 0.4)
    deep = m.under(m.box(plain, (0.5, 1, 0.5), tint=(0.9, 0.3, 0.9)), translation=[0.25, 0, 0.25])
    flipped = m.under(m.node({}), deep, m.box(plain, (1, 0.5, 1), tint=(0.3, 0.9, 0.9)), scale=[-1, 1, 1], translation=[0, 0.25, 0])
    turned = m.under(m.box(teal, (1, 1, 0.5)), flipped, rotation=[0, QUARTER, 0, QUARTER], translation=[0.5, 0, 0])
    return m.pack(m.under(m.node({}), turned, m.box(plain, (1, 1, 1), tint=(1, 0.6, 0.2)), scale=[0.5, 1, 1], rotation=[QUARTER, 0, 0, QUARTER]))


def glass():
    m = Model()
    foot, clear, core = m.paint((0.4, 0.8, 0.5)), m.paint((0.3, 0.5, 0.95), alphaMode="BLEND"), m.paint((0.8, 0.4, 0.5), 0.6, 0.3)
    m.looks[clear]["pbrMetallicRoughness"]["baseColorFactor"][3] = 0.45
    inside = m.under(m.box(core, (0.5, 1, 0.5)), translation=[0, 0.25, 0])
    return m.pack(m.box(foot, (1, 0.5, 1), (0, -0.25, 0)), m.under(m.box(clear, (1, 0.5, 1), (0, 0.25, 0)), inside))


def bend():
    def lean(x, y, z):
        return (0.5 if y > 0 else 0.0, 0.0, 0.0)

    def rise(x, y, z):
        return (0.0, 0.5 if y > 0 else 0.0, 0.0)

    m = Model()
    return m.pack(
        m.box(m.paint((0.85, 0.65, 0.5)), (1, 1, 1), bends=(lean, rise)),
        m.box(m.paint((0.4, 0.5, 0.8)), (1, 0.5, 1), bends=(lean, rise)),
    )


def leaf():
    m = Model()
    holes = m.draw(lambda x, y: (90 + x * 4, 200 - y * 3, 60, 255 if (x // 6 + y // 6) % 2 else 0))
    cut = m.paint((1, 1, 1), 0.0, 0.8, holes, alphaMode="MASK", alphaCutoff=0.5, doubleSided=True)
    bark = m.paint((0.5, 0.35, 0.2))
    twig = m.under(m.box(bark, (0.5, 0.5, 0.5)), translation=[0, 0.25, 0.25])
    return m.pack(
        m.under(m.box(cut, (1, 1, 0.001), faces=[FRONT]), twig),
        m.box(cut, (0.001, 1, 1), faces=[RIGHT]),
        m.box(bark, (0.5, 0.5, 0.5), (0, -0.25, 0)),
    )


def sided():
    m = Model()
    return m.pack(
        m.box(m.paint((0.9, 0.8, 0.4), doubleSided=True), (1, 1, 1), faces=[RIGHT, TOP, FRONT]),
        m.box(m.paint((0.4, 0.8, 0.9)), (1, 1, 1), faces=[TOP, BACK]),
    )


def rich():
    m = Model()
    color, bumps, surface, glow, coat, coat_rough, coat_bumps = [
        m.draw(lambda x, y, k=k: (int(128 + 90 * math.sin(x * 0.4 + k)), int(128 + 90 * math.cos(y * 0.5 - k)), 200, 255)) for k in range(7)
    ]
    whole = m.paint(
        (0.9, 0.9, 0.9), 0.6, 0.7, color, surface,
        normalTexture={"index": bumps}, occlusionTexture={"index": surface}, emissiveTexture={"index": glow}, emissiveFactor=[0.3, 0.1, 0.2],
        extensions={"KHR_materials_clearcoat": {
            "clearcoatFactor": 0.6, "clearcoatTexture": {"index": coat},
            "clearcoatRoughnessFactor": 0.4, "clearcoatRoughnessTexture": {"index": coat_rough}, "clearcoatNormalTexture": {"index": coat_bumps},
        }},
    )
    band = m.paint((0.3, 0.8, 0.6))
    return m.pack(m.box(whole, (1, 1, 1)), m.box(band, (1, 0.5, 1)), m.box(band, (0.5, 1, 1), tint=(0.9, 0.2, 0.2)))


def split():
    m = Model()
    color, bumps, surface, glow, coat, coat_rough, coat_bumps = [
        m.draw(lambda x, y, k=k: (int(128 + 90 * math.sin(x * 0.4 + k)), int(128 + 90 * math.cos(y * 0.5 - k)), 200, 255)) for k in range(7)
    ]
    whole = m.paint(
        (0.9, 0.9, 0.9), 0.6, 0.7, color, surface,
        normalTexture={"index": bumps}, occlusionTexture={"index": surface}, emissiveTexture={"index": glow}, emissiveFactor=[0.3, 0.1, 0.2],
        extensions={"KHR_materials_clearcoat": {
            "clearcoatFactor": 0.6, "clearcoatTexture": {"index": coat},
            "clearcoatRoughnessFactor": 0.4, "clearcoatRoughnessTexture": {"index": coat_rough}, "clearcoatNormalTexture": {"index": coat_bumps},
        }},
    )
    band = m.paint((0.3, 0.8, 0.6))
    return m.pack(m.box(whole, (1, 1, 1)), m.box(band, (0.5, 0.5, 0.5), (0, 60, 0)))


MODELS = [crate, pair, shared, nest, glass, bend, leaf, sided, rich, split]


def write(folder):
    folder.mkdir(parents=True)
    for make in MODELS:
        (folder / f"{make.__name__}.glb").write_bytes(make())
