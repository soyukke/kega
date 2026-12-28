#!/usr/bin/env python3
"""glb を、kizu で書いた host (Mac・Windows) がそのまま読める形 (.mesh) に焼く。

  python3 tools/mesh.py <glb の dir> <出力の dir> [画像の長い辺の上限]

dir の下の <名前>.glb を <出力>/<名前>.mesh にする (元より新しければ飛ばす)。Web は glb をそのまま読むので要らない。

.mesh (どれも little endian の 4 バイト):
  先頭 6 語: "KMSH"・版 (1、モーフ付きは 2、PBR マップ付きは 3、頂点色・別の基本色 UV 付きは 4)・部分の数・画像の数・頂点の数・番号の数
  部分ごとに 16 語: 番号の始め・番号の数・画像 (1 始まり。0 は無し)・旗 (1: 透ける、2: 両面、4: 光を受けない、8: 影を落とさない、32: 切り抜き、64: 金属の語は凹凸の深さ (m) で、金属粗さの画像の青が高さ。8..15 ビット目は切り抜きの境 0..255、16..23 ビット目は裏から通す光の割合 0..255。24..30 ビット目は急な面へ横から貼る画像の 1 枚の幅 (5 cm 刻み、0 は無し))・
    色 4 (線形。百万倍)・光る色 3 (強さを掛けた物。百万倍)・金属・粗さ・上塗り (百万倍)・
    版 3・4 の追加マップ 4 つ (法線・金属粗さ・AO・発光、各 1 バイト 1 始まり。0 は無し)・法線の強さ (下位 16bit, 千倍) と AO の強さ (上位 16bit, 千倍)
  頂点: f32 を 8 個 (位置 3・法線 3・uv 2) ずつ。節の変換は掛けてある。版 4 は全頂点の後に同じ順で線形 RGBA (f32 × 4)、次に基本色 UV (f32 × 2) を置く。
  番号: u32 (頂点の通し番号)。3 つで 1 枚の三角。
  画像ごとに: 長さ (バイト。版 3・4 で線形マップの時は最上位ビット 0x80000000 を立てる)・PNG か JPEG の中身 (4 の倍数まで 0 で埋める)。
  版 2・3・4 (モーフがある場合のみ、画像の後ろ): モーフ数 (u32, 1..8) + モーフごとに全頂点 × 6 f32 (位置差分 3・法線差分 3)。

透過 (KHR_materials_transmission) は薄い半透明に置き換える (Web の読み方と同じ)。
材質の extras の shadow が false なら、その部分は影を落とさない。walls (m、6.35 まで) があれば、急な面の画像はその幅で横から貼る。
relief (m、0.5 まで) があって metallicFactor が 0 なら、金属粗さの画像の青を高さとして、その深さの凹凸で描く。
画像は sips があれば長い辺を上限まで縮める (無ければそのまま)。
<ゲーム>/web/models を渡した時、<ゲーム>/native/models に同じ名前の glb があれば、Mac と Windows にはそちらを使う (画像の上限は 2048)。
"""
import array
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile

MAGIC = 0x48534D4B
MILLION = 1000000
RICH_LIMIT = 2048
TYPES = {5120: "b", 5121: "B", 5122: "h", 5123: "H", 5125: "I", 5126: "f"}
WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def read_glb(path):
    data = open(path, "rb").read()
    magic, _version, _length = struct.unpack_from("<III", data, 0)
    if magic != 0x46546C67:
        raise SystemExit(f"{path}: glb ではない")
    size, _kind = struct.unpack_from("<II", data, 12)
    doc = json.loads(data[20:20 + size])
    at = 20 + size
    blob = b""
    if at < len(data):
        size, _kind = struct.unpack_from("<II", data, at)
        blob = data[at + 8:at + 8 + size]
    return doc, blob


def view_bytes(doc, blob, index):
    view = doc["bufferViews"][index]
    start = view.get("byteOffset", 0)
    return blob[start:start + view["byteLength"]]


def accessor(doc, blob, index):
    spec = doc["accessors"][index]
    code = TYPES[spec["componentType"]]
    width = WIDTHS[spec["type"]]
    step = struct.calcsize(code) * width
    count = spec["count"]
    values = array.array(code)
    if "bufferView" in spec:
        view = doc["bufferViews"][spec["bufferView"]]
        start = view.get("byteOffset", 0) + spec.get("byteOffset", 0)
        stride = view.get("byteStride", step)
        if stride == step:
            raw = blob[start:start + step * count]
        else:
            raw = b"".join(blob[start + stride * k:start + stride * k + step] for k in range(count))
        values.frombytes(raw)
    else:
        values.frombytes(b"\x00" * (step * count))
    sparse = spec.get("sparse")
    if sparse:
        scount = sparse["count"]
        ispec = sparse["indices"]
        icode = TYPES[ispec["componentType"]]
        istep = struct.calcsize(icode)
        iview = doc["bufferViews"][ispec["bufferView"]]
        istart = iview.get("byteOffset", 0) + ispec.get("byteOffset", 0)
        istride = iview.get("byteStride", istep)
        iraw = blob[istart:istart + istep * scount] if istride == istep else b"".join(
            blob[istart + istride * k:istart + istride * k + istep] for k in range(scount)
        )
        indices = array.array(icode)
        indices.frombytes(iraw)
        vspec = sparse["values"]
        vview = doc["bufferViews"][vspec["bufferView"]]
        vstart = vview.get("byteOffset", 0) + vspec.get("byteOffset", 0)
        vstride = vview.get("byteStride", step)
        vraw = blob[vstart:vstart + step * scount] if vstride == step else b"".join(
            blob[vstart + vstride * k:vstart + vstride * k + step] for k in range(scount)
        )
        svals = array.array(code)
        svals.frombytes(vraw)
        for k, idx in enumerate(indices):
            dst = idx * width
            src = k * width
            for c in range(width):
                values[dst + c] = svals[src + c]
    return values, width


def multiply(a, b):
    return [sum(a[r * 4 + k] * b[k * 4 + c] for k in range(4)) for r in range(4) for c in range(4)]


def local_matrix(node):
    if "matrix" in node:
        m = node["matrix"]
        return [m[c * 4 + r] for r in range(4) for c in range(4)]
    tx, ty, tz = node.get("translation", [0.0, 0.0, 0.0])
    x, y, z, w = node.get("rotation", [0.0, 0.0, 0.0, 1.0])
    sx, sy, sz = node.get("scale", [1.0, 1.0, 1.0])
    return [
        (1 - 2 * (y * y + z * z)) * sx, (2 * (x * y - z * w)) * sy, (2 * (x * z + y * w)) * sz, tx,
        (2 * (x * y + z * w)) * sx, (1 - 2 * (x * x + z * z)) * sy, (2 * (y * z - x * w)) * sz, ty,
        (2 * (x * z - y * w)) * sx, (2 * (y * z + x * w)) * sy, (1 - 2 * (x * x + y * y)) * sz, tz,
        0.0, 0.0, 0.0, 1.0,
    ]


IDENTITY = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]


def placed(doc):
    """(メッシュの番号, 世界への行列) を並べる。"""
    out = []
    nodes = doc.get("nodes", [])
    scenes = doc.get("scenes", [])
    roots = scenes[doc.get("scene", 0)]["nodes"] if scenes else list(range(len(nodes)))

    def walk(index, parent):
        node = nodes[index]
        world = multiply(parent, local_matrix(node))
        if "mesh" in node:
            out.append((node["mesh"], world))
        for child in node.get("children", []):
            walk(child, world)

    for root in roots:
        walk(root, IDENTITY)
    return out


def normal_matrix(m):
    a, b, c, d, e, f, g, h, i = m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    if abs(det) < 1e-12:
        return [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
    return [
        (e * i - f * h) / det, (f * g - d * i) / det, (d * h - e * g) / det,
        (c * h - b * i) / det, (a * i - c * g) / det, (b * g - a * h) / det,
        (b * f - c * e) / det, (c * d - a * f) / det, (a * e - b * d) / det,
    ]


def det3(m):
    a, b, c = m[0], m[1], m[2]
    d, e, f = m[4], m[5], m[6]
    g, h, i = m[8], m[9], m[10]
    return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)


def interleave(position, normal, uv, world):
    count = len(position) // 3
    out = array.array("f", bytes(count * 32))
    xs, ys, zs = position[0::3], position[1::3], position[2::3]
    if world == IDENTITY:
        out[0::8], out[1::8], out[2::8] = xs, ys, zs
        if normal is not None:
            out[3::8], out[4::8], out[5::8] = normal[0::3], normal[1::3], normal[2::3]
    else:
        m = world
        out[0::8] = array.array("f", [m[0] * x + m[1] * y + m[2] * z + m[3] for x, y, z in zip(xs, ys, zs)])
        out[1::8] = array.array("f", [m[4] * x + m[5] * y + m[6] * z + m[7] for x, y, z in zip(xs, ys, zs)])
        out[2::8] = array.array("f", [m[8] * x + m[9] * y + m[10] * z + m[11] for x, y, z in zip(xs, ys, zs)])
        if normal is not None:
            n = normal_matrix(m)
            turned = []
            for x, y, z in zip(normal[0::3], normal[1::3], normal[2::3]):
                a, b, c = n[0] * x + n[1] * y + n[2] * z, n[3] * x + n[4] * y + n[5] * z, n[6] * x + n[7] * y + n[8] * z
                length = (a * a + b * b + c * c) ** 0.5 or 1.0
                turned.append((a / length, b / length, c / length))
            out[3::8] = array.array("f", [t[0] for t in turned])
            out[4::8] = array.array("f", [t[1] for t in turned])
            out[5::8] = array.array("f", [t[2] for t in turned])
    if normal is None:
        out[4::8] = array.array("f", [1.0] * count)
    if uv is not None:
        out[6::8], out[7::8] = uv[0::2], uv[1::2]
    return out


def flat_normals(vertices, indices):
    """法線の無い部分は、面ごとの法線にする (頂点を面ごとに分ける)。"""
    out = array.array("f")
    for k in range(0, len(indices), 3):
        corner = [vertices[i * 8:i * 8 + 8] for i in indices[k:k + 3]]
        ux, uy, uz = (corner[1][j] - corner[0][j] for j in range(3))
        vx, vy, vz = (corner[2][j] - corner[0][j] for j in range(3))
        nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
        length = (nx * nx + ny * ny + nz * nz) ** 0.5 or 1.0
        for c in corner:
            out.extend([c[0], c[1], c[2], nx / length, ny / length, nz / length, c[6], c[7]])
    return out, array.array("I", range(len(indices)))


def pick_texture(doc, tex_info, is_linear, images):
    if not tex_info or "index" not in tex_info:
        return 0
    source = doc["textures"][tex_info["index"]].get("source")
    if source is None:
        return 0
    key = (source, is_linear)
    if key not in images:
        if len(images) >= 255:
            return 0
        images[key] = len(images) + 1
    return images[key]


def material_words(doc, index, images):
    spec = doc["materials"][index] if index is not None else {}
    pbr = spec.get("pbrMetallicRoughness", {})
    color = list(pbr.get("baseColorFactor", [1.0, 1.0, 1.0, 1.0]))
    extensions = spec.get("extensions", {})
    flags = 0
    if spec.get("alphaMode") == "BLEND":
        flags |= 1
    if spec.get("alphaMode") == "MASK":
        flags |= 32 | (min(255, max(1, round(spec.get("alphaCutoff", 0.5) * 255))) << 8)
    leaf = extensions.get("KHR_materials_diffuse_transmission", {}).get("diffuseTransmissionFactor", 0.0)
    flags |= min(255, max(0, round(leaf * 255))) << 16
    through = extensions.get("KHR_materials_transmission", {}).get("transmissionFactor", 0.0)
    if through > 0:
        color[3] = 1 - 0.88 * through
        flags |= 1
    if spec.get("doubleSided"):
        flags |= 2
    if "KHR_materials_unlit" in extensions:
        flags |= 4
    if spec.get("extras", {}).get("shadow") is False:
        flags |= 8
    flags |= min(127, max(0, round(spec.get("extras", {}).get("walls", 0.0) * 20))) << 24
    metal = pbr.get("metallicFactor", 1.0)
    relief = min(0.5, max(0.0, spec.get("extras", {}).get("relief", 0.0)))
    if relief > 0 and metal == 0 and "metallicRoughnessTexture" in pbr and not flags & 33:
        flags |= 64
        metal = relief
    strength = extensions.get("KHR_materials_emissive_strength", {}).get("emissiveStrength", 1.0)
    glow = [c * strength for c in spec.get("emissiveFactor", [0.0, 0.0, 0.0])]
    coat = extensions.get("KHR_materials_clearcoat", {}).get("clearcoatFactor", 0.0)
    image = pick_texture(doc, pbr.get("baseColorTexture"), False, images)
    normal_info = spec.get("normalTexture")
    normal_idx = pick_texture(doc, normal_info, True, images)
    normal_scale = normal_info.get("scale", 1.0) if normal_idx else 1.0
    mr_idx = pick_texture(doc, pbr.get("metallicRoughnessTexture"), True, images)
    ao_info = spec.get("occlusionTexture")
    ao_idx = pick_texture(doc, ao_info, True, images)
    ao_strength = ao_info.get("strength", 1.0) if ao_idx else 1.0
    emissive_idx = pick_texture(doc, spec.get("emissiveTexture"), False, images)
    extra_maps = normal_idx | (mr_idx << 8) | (ao_idx << 16) | (emissive_idx << 24)
    n_milli = min(65535, max(0, int(round(normal_scale * 1000))))
    ao_milli = min(65535, max(0, int(round(ao_strength * 1000))))
    extra_scales = n_milli | (ao_milli << 16)
    values = color + glow + [metal, pbr.get("roughnessFactor", 1.0), coat]
    return image, flags, [int(round(v * MILLION)) for v in values], extra_maps, extra_scales


def jpeg_size(raw):
    at = 2
    while at + 9 < len(raw) and raw[at] == 0xFF:
        kind = raw[at + 1]
        if 0xC0 <= kind <= 0xCF and kind not in (0xC4, 0xC8, 0xCC):
            height, width = struct.unpack_from(">HH", raw, at + 5)
            return width, height
        at += 2 + struct.unpack_from(">H", raw, at + 2)[0]
    return 0, 0


def shrink(raw, limit, mime):
    """画像の長い辺を limit まで縮める (sips がある時だけ)。"""
    if limit <= 0 or not shutil.which("sips"):
        return raw
    width = height = 0
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        width, height = struct.unpack_from(">II", raw, 16)
    elif raw[:2] == b"\xff\xd8":
        width, height = jpeg_size(raw)
    if 0 < max(width, height) <= limit:
        return raw
    suffix = ".jpg" if mime == "image/jpeg" else ".png"
    with tempfile.TemporaryDirectory() as scratch:
        source = os.path.join(scratch, "in" + suffix)
        target = os.path.join(scratch, "out.png")
        open(source, "wb").write(raw)
        done = subprocess.run(["sips", "-Z", str(limit), "-s", "format", "png", source, "--out", target], capture_output=True)
        if done.returncode != 0 or not os.path.exists(target):
            return raw
        return open(target, "rb").read()


MAX_MORPHS = 8


def transform_deltas(pos_d, norm_d, count, world):
    """Transform morph target POSITION / NORMAL deltas by node world linear 3x3 into packed 6-float/vert array."""
    out = array.array("f", bytes(count * 24))
    if pos_d is not None:
        xs, ys, zs = pos_d[0::3], pos_d[1::3], pos_d[2::3]
        if world == IDENTITY:
            out[0::6], out[1::6], out[2::6] = xs, ys, zs
        else:
            m = world
            out[0::6] = array.array("f", [m[0] * x + m[1] * y + m[2] * z for x, y, z in zip(xs, ys, zs)])
            out[1::6] = array.array("f", [m[4] * x + m[5] * y + m[6] * z for x, y, z in zip(xs, ys, zs)])
            out[2::6] = array.array("f", [m[8] * x + m[9] * y + m[10] * z for x, y, z in zip(xs, ys, zs)])
    if norm_d is not None:
        xs, ys, zs = norm_d[0::3], norm_d[1::3], norm_d[2::3]
        if world == IDENTITY:
            out[3::6], out[4::6], out[5::6] = xs, ys, zs
        else:
            n = normal_matrix(world)
            out[3::6] = array.array("f", [n[0] * x + n[1] * y + n[2] * z for x, y, z in zip(xs, ys, zs)])
            out[4::6] = array.array("f", [n[3] * x + n[4] * y + n[5] * z for x, y, z in zip(xs, ys, zs)])
            out[5::6] = array.array("f", [n[6] * x + n[7] * y + n[8] * z for x, y, z in zip(xs, ys, zs)])
    return out


def normalized_attribute(doc, blob, index):
    values, width = accessor(doc, blob, index)
    if values.typecode != "f":
        scale = {"B": 255.0, "H": 65535.0}[values.typecode]
        values = array.array("f", [v / scale for v in values])
    return values, width


def color_coordinates(doc, primitive):
    index = primitive.get("material")
    material = doc["materials"][index] if index is not None else {}
    texture = material.get("pbrMetallicRoughness", {}).get("baseColorTexture", {})
    transform = texture.get("extensions", {}).get("KHR_texture_transform", {})
    channel = transform.get("texCoord", texture.get("texCoord", 0))
    return channel, transform


def surface_coordinates(doc, blob, attributes, channel, transform):
    attribute = attributes.get(f"TEXCOORD_{channel}")
    if attribute is None:
        return None
    values, width = normalized_attribute(doc, blob, attribute)
    if width != 2:
        raise ValueError("TEXCOORD must be VEC2")
    if transform:
        x, y = transform.get("offset", [0, 0])
        sx, sy = transform.get("scale", [1, 1])
        theta = transform.get("rotation", 0)
        c, s = math.cos(theta), math.sin(theta)
        for i in range(0, len(values), 2):
            u, v = values[i] * sx, values[i + 1] * sy
            values[i], values[i + 1] = x + u * c - v * s, y + u * s + v * c
    return values


def vertex_colors(doc, blob, attributes, count, expanded):
    if "COLOR_0" not in attributes:
        return array.array("f", [1.0]) * (4 * (count if expanded is None else len(expanded)))
    values, width = normalized_attribute(doc, blob, attributes["COLOR_0"])
    if width not in (3, 4) or len(values) != count * width:
        raise ValueError("COLOR_0 must supply RGB or RGBA for every vertex")
    colors = array.array("f", [1.0]) * (4 * count)
    for channel in range(width):
        colors[channel::4] = values[channel::width]
    if expanded is None:
        return colors
    return array.array("f", (colors[i * 4 + c] for i in expanded for c in range(4)))


def bake(source, target, limit):
    doc, blob = read_glb(source)
    vertices = array.array("f")
    indices = array.array("I")
    parts = []
    images = {}
    placed_nodes = placed(doc)
    extended = False
    colors = array.array("f")
    base_coordinates = array.array("f")
    morph_count = 0
    for mesh_index, _world in placed_nodes:
        for primitive in doc["meshes"][mesh_index]["primitives"]:
            if primitive.get("mode", 4) != 4:
                continue
            channel, transform = color_coordinates(doc, primitive)
            extended |= "COLOR_0" in primitive["attributes"] or channel != 0 or bool(transform)
            morph_count = max(morph_count, min(MAX_MORPHS, len(primitive.get("targets", []))))
    morph_buffers = [array.array("f") for _ in range(morph_count)]

    for mesh_index, world in placed_nodes:
        for primitive in doc["meshes"][mesh_index]["primitives"]:
            if primitive.get("mode", 4) != 4:
                continue
            attributes = primitive["attributes"]
            position, _ = accessor(doc, blob, attributes["POSITION"])
            normal = accessor(doc, blob, attributes["NORMAL"])[0] if "NORMAL" in attributes else None
            uv = surface_coordinates(doc, blob, attributes, 0, None)
            packed = interleave(position, normal, uv, world)
            raw_count = len(packed) // 8
            if "indices" in primitive:
                picked = array.array("I", accessor(doc, blob, primitive["indices"])[0])
            else:
                picked = array.array("I", range(raw_count))
            if det3(world) < 0.0:
                for k in range(0, len(picked) - 2, 3):
                    picked[k + 1], picked[k + 2] = picked[k + 2], picked[k + 1]
            orig_picked = picked
            if normal is None:
                packed, picked = flat_normals(packed, picked)
            if extended:
                order = orig_picked if normal is None else None
                colors.extend(vertex_colors(doc, blob, attributes, raw_count, order))
                channel, transform = color_coordinates(doc, primitive)
                coords = surface_coordinates(doc, blob, attributes, channel, transform) if channel or transform else uv
                if coords is None:
                    coords = array.array("f", bytes(8 * raw_count))
                if len(coords) != raw_count * 2:
                    raise ValueError("Missing base color texture coordinates")
                if order is not None:
                    coords = array.array("f", (coords[2 * i + c] for i in order for c in (0, 1)))
                base_coordinates.extend(coords)
            final_count = len(packed) // 8
            base = len(vertices) // 8
            image, flags, values, extra_maps, extra_scales = material_words(doc, primitive.get("material"), images)
            parts.append([len(indices), len(picked), image, flags] + values + [extra_maps, extra_scales])
            vertices.extend(packed)
            indices.extend(array.array("I", [i + base for i in picked]) if base else picked)
            if morph_count > 0:
                prim_targets = primitive.get("targets", [])
                for t_idx in range(morph_count):
                    if t_idx < len(prim_targets):
                        tspec = prim_targets[t_idx]
                        pos_d = accessor(doc, blob, tspec["POSITION"])[0] if "POSITION" in tspec else None
                        norm_d = accessor(doc, blob, tspec["NORMAL"])[0] if "NORMAL" in tspec else None
                        deltas = transform_deltas(pos_d, norm_d, raw_count, world)
                        if normal is None:
                            # Expand morph deltas to match flat_normals unindexed vertices
                            exp_d = array.array("f", bytes(final_count * 24))
                            for out_i, src_i in enumerate(orig_picked):
                                exp_d[out_i * 6:out_i * 6 + 6] = deltas[src_i * 6:src_i * 6 + 6]
                            deltas = exp_d
                        morph_buffers[t_idx].extend(deltas)
                    else:
                        morph_buffers[t_idx].extend(array.array("f", bytes(final_count * 24)))

    has_pbr_maps = any(part[14] != 0 for part in parts)
    version = 4 if extended else 3 if has_pbr_maps else (2 if morph_count > 0 else 1)
    out = bytearray(struct.pack("<6I", MAGIC, version, len(parts), len(images), len(vertices) // 8, len(indices)))
    for part in parts:
        out += struct.pack("<4I10i2I", *part)
    if sys.byteorder != "little":
        vertices.byteswap()
        colors.byteswap()
        base_coordinates.byteswap()
        indices.byteswap()
    out += vertices.tobytes()
    out += colors.tobytes()
    out += base_coordinates.tobytes()
    out += indices.tobytes()
    for (index, is_linear), _slot in sorted(images.items(), key=lambda item: item[1]):
        spec = doc["images"][index]
        raw = shrink(bytes(view_bytes(doc, blob, spec["bufferView"])), limit, spec.get("mimeType", "image/png"))
        size_word = len(raw) | (0x80000000 if (version >= 3 and is_linear) else 0)
        out += struct.pack("<I", size_word) + raw + b"\0" * (-len(raw) % 4)
    if morph_count > 0:
        out += struct.pack("<I", morph_count)
        for mb in morph_buffers:
            if sys.byteorder != "little":
                mb.byteswap()
            out += mb.tobytes()
    os.makedirs(os.path.dirname(os.path.abspath(target)), exist_ok=True)
    tmp = f"{target}.tmp.{os.getpid()}"
    try:
        with open(tmp, "wb") as f:
            f.write(out)
        os.replace(tmp, target)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def main():
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    source, target = sys.argv[1], sys.argv[2]
    limit = int(sys.argv[3]) if len(sys.argv) > 3 else 1024
    rich = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(source))), "native", "models")
    found = {}
    for folder, most in ((source, limit), (rich, max(limit, RICH_LIMIT))):
        for root, _dirs, files in os.walk(folder):
            for name in files:
                if name.endswith(".glb"):
                    path = os.path.join(root, name)
                    found[os.path.relpath(path, folder)] = (path, most)
    expected = set()
    made = 0
    for name, (path, most) in sorted(found.items()):
        out = os.path.join(target, name)[:-4] + ".mesh"
        expected.add(os.path.normpath(out))
        stamp = max(os.path.getmtime(path), os.path.getmtime(__file__))
        if os.path.exists(out) and int(os.path.getmtime(out)) == int(stamp):
            continue
        bake(path, out, most)
        os.utime(out, (stamp, stamp))
        made += 1
    if os.path.isdir(target):
        for root, _dirs, files in os.walk(target):
            for name in files:
                if name.endswith(".mesh"):
                    full = os.path.normpath(os.path.join(root, name))
                    if full not in expected:
                        os.unlink(full)
    print(f"mesh: {made} 個を焼いた ({target})", file=sys.stderr)


if __name__ == "__main__":
    main()
