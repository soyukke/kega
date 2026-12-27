import array
import binascii
import json
import math
import struct
import zlib


def pack_glb(doc, blob):
    head = json.dumps(doc, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    blob += b"\0" * (-len(blob) % 4)
    return (
        struct.pack("<III", 0x46546C67, 2, 28 + len(head) + len(blob))
        + struct.pack("<II", len(head), 0x4E4F534A) + head
        + struct.pack("<II", len(blob), 0x004E4942) + blob
    )


class Builder:
    def __init__(self):
        self.blob = b""
        self.views = []
        self.accessors = []

    def add(self, values, code, kind, ranged=False):
        data = array.array(code, values).tobytes()
        self.views.append({"buffer": 0, "byteOffset": len(self.blob), "byteLength": len(data)})
        self.blob += data
        width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[kind]
        entry = {"bufferView": len(self.views) - 1, "componentType": 5126 if code == "f" else 5125, "count": len(values) // width, "type": kind}
        if ranged:
            entry["min"] = [min(values[k::3]) for k in range(3)]
            entry["max"] = [max(values[k::3]) for k in range(3)]
        self.accessors.append(entry)
        return len(self.accessors) - 1

    def finish(self, meshes, materials, pictures=(), nodes=None, roots=None, extensions=()):
        nodes = nodes or [{"mesh": k} for k in range(len(meshes))]
        sources = []
        for data in pictures:
            self.blob += b"\0" * (-len(self.blob) % 4)
            self.views.append({"buffer": 0, "byteOffset": len(self.blob), "byteLength": len(data)})
            self.blob += data
            sources.append({"bufferView": len(self.views) - 1, "mimeType": "image/png"})
        doc = {
            "asset": {"version": "2.0"},
            "scene": 0,
            "scenes": [{"nodes": roots or list(range(len(nodes)))}],
            "nodes": nodes,
            "meshes": meshes,
            "materials": materials,
            "accessors": self.accessors,
            "bufferViews": self.views,
            "buffers": [{"byteLength": len(self.blob)}],
        }
        if sources:
            doc["images"] = sources
            doc["textures"] = [{"source": k} for k in range(len(sources))]
        if extensions:
            doc["extensionsUsed"] = list(extensions)
        return pack_glb(doc, self.blob)


def lathe(profile, sides):
    positions, normals, uvs, indices = [], [], [], []
    for level, (radius, height) in enumerate(profile):
        before = profile[max(level - 1, 0)]
        after = profile[min(level + 1, len(profile) - 1)]
        dr, dh = after[0] - before[0], after[1] - before[1]
        size = math.hypot(dr, dh) or 1.0
        for side in range(sides + 1):
            a = side / sides * math.tau
            positions += [radius * math.cos(a), height, radius * math.sin(a)]
            normals += [dh / size * math.cos(a), -dr / size, dh / size * math.sin(a)]
            uvs += [side / sides, level / (len(profile) - 1)]
    for level in range(len(profile) - 1):
        for side in range(sides):
            a = level * (sides + 1) + side
            b = a + sides + 1
            indices += [a, b, a + 1, a + 1, b, b + 1]
    return positions, normals, uvs, indices


def material(name, color, metal, rough):
    return {"name": name, "pbrMetallicRoughness": {"baseColorFactor": [*color, 1.0], "metallicFactor": metal, "roughnessFactor": rough}}


def tower(looks, step, pictures=()):
    out = Builder()
    meshes = []
    for k in range(len(looks)):
        low = k * step
        wide = 0.36 - k * 0.045
        profile = [(0.0, low), (wide * 0.8, low), (wide, low + 0.03), (wide * 1.04, low + 0.1), (wide, low + 0.17), (wide * 0.8, low + 0.2), (0.0, low + 0.2)]
        p, n, t, i = lathe(profile, 28)
        meshes.append({"primitives": [{
            "attributes": {"POSITION": out.add(p, "f", "VEC3", True), "NORMAL": out.add(n, "f", "VEC3"), "TEXCOORD_0": out.add(t, "f", "VEC2")},
            "indices": out.add(i, "I", "SCALAR"),
            "material": k,
        }]})
    return out.finish(meshes, looks, pictures)


def stack():
    return tower([material(*look) for look in [
        ("base", (0.35, 0.37, 0.42), 0.8, 0.35),
        ("band", (0.75, 0.34, 0.22), 0.0, 0.5),
        ("core", (0.82, 0.8, 0.74), 0.0, 0.65),
        ("trim", (0.78, 0.62, 0.28), 1.0, 0.25),
        ("cap", (0.22, 0.5, 0.56), 0.1, 0.4),
    ]], 0.2)


def relief():
    def bumps(x, y):
        return (128 + int(60 * math.sin(x * 0.4)), 128 + int(60 * math.cos(y * 0.4)), 215, 255)

    def surface(x, y):
        return (255 - (x * y) % 90, 70 + (x // 8 + y // 8) % 2 * 110, 255 if y % 16 < 8 else 40, 255)

    def lamps(x, y):
        return (255, 170, 60, 255) if x % 16 < 3 and y % 16 < 3 else (0, 0, 0, 255)

    def paint(x, y):
        return (120 + x, 90 + y, 150, 255)

    looks = []
    for k, look in enumerate([
        ("foot", (0.8, 0.8, 0.84), 0.9, 0.7),
        ("belt", (0.86, 0.5, 0.36), 0.2, 0.9),
        ("body", (0.82, 0.86, 0.78), 0.4, 0.8),
        ("head", (0.5, 0.7, 0.86), 1.0, 0.6),
    ]):
        one = material(*look)
        one["normalTexture"] = {"index": 0, "scale": 0.4 + k * 0.2}
        one["pbrMetallicRoughness"]["metallicRoughnessTexture"] = {"index": 1}
        one["occlusionTexture"] = {"index": 1, "strength": 0.8}
        if k % 2 == 0:
            one["pbrMetallicRoughness"]["baseColorTexture"] = {"index": 3}
        if k == 3:
            one["emissiveTexture"] = {"index": 2}
            one["emissiveFactor"] = [1.0, 1.0, 1.0]
        looks.append(one)
    return tower(looks, 0.215, [picture(64, draw) for draw in (bumps, surface, lamps, paint)])


def bend():
    out = Builder()
    profile = [(0.0, 0.0)] + [(0.34 + 0.04 * math.sin(k * 0.7), k * 0.05) for k in range(33)] + [(0.0, 1.6)]
    p, n, t, i = lathe(profile, 32)
    lean, swell = [], []
    for k in range(0, len(p), 3):
        x, y, z = p[k:k + 3]
        lean += [0.5 * y * y, 0.0, 0.0]
        grow = 0.5 * math.sin(min(y / 1.6, 1.0) * math.pi)
        swell += [x * grow, 0.0, z * grow]
    flat = [0.0] * len(p)
    mesh = {"primitives": [{
        "attributes": {"POSITION": out.add(p, "f", "VEC3", True), "NORMAL": out.add(n, "f", "VEC3"), "TEXCOORD_0": out.add(t, "f", "VEC2")},
        "indices": out.add(i, "I", "SCALAR"),
        "material": 0,
        "targets": [{"POSITION": out.add(d, "f", "VEC3", True), "NORMAL": out.add(flat, "f", "VEC3")} for d in (lean, swell)],
    }], "weights": [0.0, 0.0]}
    return out.finish([mesh], [material("skin", (0.8, 0.62, 0.5), 0.0, 0.55)])


def picture(size, draw):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", binascii.crc32(kind + data))
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            rows += bytes(draw(x, y))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">2I5B", size, size, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes(rows)))
        + chunk(b"IEND", b"")
    )


def badge(size):
    def dot(x, y):
        far = math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2)
        return (90 + x, 110 + y, 200, max(0, min(255, int((1.0 - far) * 1024))))
    return picture(size, dot)


def write(folder):
    (folder / "models").mkdir(parents=True)
    (folder / "images").mkdir()
    (folder / "models/stack.glb").write_bytes(stack())
    (folder / "models/bend.glb").write_bytes(bend())
    (folder / "models/relief.glb").write_bytes(relief())
    (folder / "images/badge.png").write_bytes(badge(64))
