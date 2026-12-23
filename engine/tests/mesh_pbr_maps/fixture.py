import json
import math
import struct
import zlib
from pathlib import Path


def png_rgba(width, height, pixel_fn):
    rows = bytearray()
    for y in range(height):
        rows.append(0)
        for x in range(width):
            r, g, b, a = pixel_fn(x, y, width, height)
            rows.extend((r, g, b, a))

    def chunk(tag, data):
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows))) + chunk(b"IEND", b"")


def cube_geometry():
    # 6 faces x 4 vertices, standard CCW outward winding, UV (0,0) top-left to (1,1) bottom-right
    faces = [
        # +Z (front facing camera at -Z? wait camera at (0, 2, -5) looks toward +Z, so -Z faces camera!)
        ((0, 0, -1), ((-1, 1, -1), (1, 1, -1), (1, -1, -1), (-1, -1, -1))),
        ((0, 0, 1), ((1, 1, 1), (-1, 1, 1), (-1, -1, 1), (1, -1, 1))),
        ((-1, 0, 0), ((-1, 1, 1), (-1, 1, -1), (-1, -1, -1), (-1, -1, 1))),
        ((1, 0, 0), ((1, 1, -1), (1, 1, 1), (1, -1, 1), (1, -1, -1))),
        ((0, 1, 0), ((-1, 1, 1), (1, 1, 1), (1, 1, -1), (-1, 1, -1))),
        ((0, -1, 0), ((-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1))),
    ]
    pos = []
    nor = []
    uv = []
    idx = []
    uvs = ((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0))
    for normal, corners in faces:
        base = len(pos) // 3
        for corner, tc in zip(corners, uvs):
            pos.extend(corner)
            nor.extend(normal)
            uv.extend(tc)
        idx.extend((base, base + 1, base + 2, base, base + 2, base + 3))
    return pos, nor, uv, idx


def dome_geometry(rows=24, sides=48, repeat=0.8):
    pos, nor, uv, idx = [], [], [], []
    for r in range(rows + 1):
        up = math.pi * 0.5 * r / rows
        for s in range(sides + 1):
            a = 2 * math.pi * s / sides
            n = (math.sin(up) * math.cos(a), math.cos(up), math.sin(up) * math.sin(a))
            nor.extend(n)
            p = (1.3 * n[0], 1.5 * n[1] - 0.6, 1.3 * n[2])
            pos.extend(p)
            uv.extend((p[0] / repeat, p[2] / repeat))
    for r in range(rows):
        for s in range(sides):
            a, b = r * (sides + 1) + s, (r + 1) * (sides + 1) + s
            idx.extend((a, a + 1, b, b, a + 1, b + 1))
    return pos, nor, uv, idx


def write_glb(path, material, png_images, geometry=cube_geometry):
    pos, nor, uv, idx = geometry()
    blob = bytearray()
    views = []

    def add_view(raw, target=None):
        while len(blob) % 4:
            blob.append(0)
        offset = len(blob)
        blob.extend(raw)
        v = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw)}
        if target is not None:
            v["target"] = target
        views.append(v)
        return len(views) - 1

    pos_view = add_view(struct.pack(f"<{len(pos)}f", *pos), 34962)
    nor_view = add_view(struct.pack(f"<{len(nor)}f", *nor), 34962)
    uv_view = add_view(struct.pack(f"<{len(uv)}f", *uv), 34962)
    idx_view = add_view(struct.pack(f"<{len(idx)}H", *idx), 34963)

    images = []
    textures = []
    for raw in png_images:
        iv = add_view(raw)
        images.append({"bufferView": iv, "mimeType": "image/png"})
        textures.append({"source": len(images) - 1})

    while len(blob) % 4:
        blob.append(0)

    doc = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{
            "primitives": [{
                "attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2},
                "indices": 3,
                "material": 0,
            }]
        }],
        "materials": [material],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": views,
        "accessors": [
            {"bufferView": pos_view, "componentType": 5126, "count": len(pos) // 3, "type": "VEC3", "min": [min(pos[a::3]) for a in range(3)], "max": [max(pos[a::3]) for a in range(3)]},
            {"bufferView": nor_view, "componentType": 5126, "count": len(nor) // 3, "type": "VEC3"},
            {"bufferView": uv_view, "componentType": 5126, "count": len(uv) // 2, "type": "VEC2"},
            {"bufferView": idx_view, "componentType": 5123, "count": len(idx), "type": "SCALAR"},
        ],
    }
    if images:
        doc["images"] = images
        doc["textures"] = textures

    header_json = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    while len(header_json) % 4:
        header_json += b" "

    total = 12 + 8 + len(header_json) + 8 + len(blob)
    out = (
        struct.pack("<III", 0x46546C67, 2, total)
        + struct.pack("<II", len(header_json), 0x4E4F534A)
        + header_json
        + struct.pack("<II", len(blob), 0x004E4942)
        + bytes(blob)
    )
    Path(path).write_bytes(out)


def make(out_dir):
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)

    # 0: plain matte gray cube (KMSH v1)
    write_glb(out / "plain.glb", {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.7, 0.72, 0.75, 1.0],
            "metallicFactor": 0.0,
            "roughnessFactor": 0.5,
        }
    }, [])

    # 1: tangent-space normal map with asymmetric tilted pyramid/waves (tests X and Y tangent signs!)
    def normal_px(x, y, w, h):
        u = (x + 0.5) / w
        v = (y + 0.5) / h
        # Top half tilts up (+Y in OpenGL normal map), bottom half tilts right (+X)
        if v < 0.5:
            nx, ny, nz = 0.0, 0.8, 0.6
        else:
            nx, ny, nz = 0.8 if u < 0.5 else -0.8, -0.3, 0.52
        length = math.sqrt(nx * nx + ny * ny + nz * nz)
        nx, ny, nz = nx / length, ny / length, nz / length
        return (
            int(round((nx * 0.5 + 0.5) * 255)),
            int(round((ny * 0.5 + 0.5) * 255)),
            int(round((nz * 0.5 + 0.5) * 255)),
            255,
        )

    write_glb(out / "normal.glb", {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.7, 0.72, 0.75, 1.0],
            "metallicFactor": 0.0,
            "roughnessFactor": 0.45,
        },
        "normalTexture": {"index": 0, "scale": 1.0},
    }, [png_rgba(64, 64, normal_px)])

    # 2: metallicRoughnessTexture (G=roughness, B=metallic): left glossy metal, right matte dielectric
    def mr_px(x, y, w, h):
        if x < w // 2:
            return (255, 25, 255, 255)   # rough ~0.10, metal 1.0
        return (255, 240, 0, 255)        # rough ~0.94, metal 0.0

    write_glb(out / "mr.glb", {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.85, 0.75, 0.45, 1.0],
            "metallicFactor": 1.0,
            "roughnessFactor": 1.0,
            "metallicRoughnessTexture": {"index": 0},
        },
    }, [png_rgba(64, 64, mr_px)])

    # 3: occlusionTexture (R=AO): top bright (1.0), bottom dark (0.1)
    def ao_px(x, y, w, h):
        v = 255 if y < h // 2 else 25
        return (v, v, v, 255)

    write_glb(out / "ao.glb", {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.7, 0.72, 0.75, 1.0],
            "metallicFactor": 0.0,
            "roughnessFactor": 0.6,
        },
        "occlusionTexture": {"index": 0, "strength": 1.0},
    }, [png_rgba(64, 64, ao_px)])

    # 4: emissiveTexture: bright cyan band in the middle, black elsewhere
    def em_px(x, y, w, h):
        if h // 3 <= y < 2 * h // 3 and w // 4 <= x < 3 * w // 4:
            return (40, 230, 255, 255)
        return (0, 0, 0, 255)

    write_glb(out / "emissive.glb", {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.25, 0.28, 0.32, 1.0],
            "metallicFactor": 0.0,
            "roughnessFactor": 0.6,
        },
        "emissiveFactor": [1.0, 1.0, 1.0],
        "emissiveTexture": {"index": 0},
    }, [png_rgba(64, 64, em_px)])

    # 5, 6: pictures laid from above on a dome, without and with walls (steep faces take them from the side)
    def tile_px(x, y, w, h):
        line = x % 32 < 4 or y % 32 < 4
        shade = 235 if line else 120
        return (shade, shade if x < w // 2 else 60, shade if y < h // 2 else 60, 255)

    def bump_px(x, y, w, h):
        k = 0.5 * math.sin(2 * math.pi * x / 32), 0.5 * math.cos(2 * math.pi * y / 32)
        long = math.sqrt(k[0] * k[0] + k[1] * k[1] + 1.0)
        return tuple(int(round((v / long * 0.5 + 0.5) * 255)) for v in (k[0], k[1], 1.0)) + (255,)

    def orm_px(x, y, w, h):
        return (255 if y % 64 < 32 else 150, 80 if x % 64 < 32 else 220, 0, 255)

    def high_px(x, y, w, h):
        high = 0.5 + 0.5 * math.sin(2 * math.pi * x / 64) * math.cos(2 * math.pi * y / 64)
        return orm_px(x, y, w, h)[:2] + (int(round(high * 255)), 255)

    # 7: the same dome with a height picture (blue of the metallic-roughness picture) 0.2 m deep
    pictures = [png_rgba(128, 128, px) for px in (tile_px, bump_px, orm_px)]
    high = pictures[:2] + [png_rgba(128, 128, high_px)]
    for name, extras in (("above", {}), ("steep", {"walls": 0.8}), ("relief", {"relief": 0.2})):
        write_glb(out / f"{name}.glb", {
            "pbrMetallicRoughness": {
                "baseColorTexture": {"index": 0},
                "metallicRoughnessTexture": {"index": 2},
                "metallicFactor": 0.0,
            },
            "normalTexture": {"index": 1},
            "occlusionTexture": {"index": 2},
            "extras": extras,
        }, high if name == "relief" else pictures, dome_geometry)
