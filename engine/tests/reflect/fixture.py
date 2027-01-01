import math
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "render_mixed"))
import assets

WIDTH = 512
SUN = (0.2, 40.0)


def toward(u, v):
    low, turn = v * math.pi, u * math.tau
    return math.sin(low) * math.cos(turn), math.cos(low), math.sin(low) * math.sin(turn)


def light(u, v):
    x, up, z = toward(u, v)
    after = (u - SUN[0]) % 1.0
    color = [0.9 - 0.7 * up**0.5, 0.95 - 0.5 * up**0.5, 1.05 - 0.1 * up**0.5] if up > 0 else [0.16, 0.14, 0.11]
    if -0.15 < up < 0.45 and 0.15 < after < 0.3:
        color = [0.1, 0.2, 1.6]
    if -0.15 < up < 0.45 and 0.7 < after < 0.85:
        color = [1.6, 0.15, 0.1]
    if -0.1 < up < 0.3 and 0.45 < after < 0.55:
        color = [6.0, 5.5, 4.5] if int(u * 80) % 2 else [0.05, 0.05, 0.05]
    if up < -0.15 and int(u * 24) % 2:
        color = [0.34, 0.3, 0.22]
    high = math.radians(SUN[1])
    near = x * math.cos(high) * math.cos(SUN[0] * math.tau) + up * math.sin(high) + z * math.cos(high) * math.sin(SUN[0] * math.tau)
    if near > math.cos(math.radians(1.2)):
        return [9000.0, 8200.0, 6800.0]
    return [c + 2.5 * tint * max(near, 0.0) ** 300 for c, tint in zip(color, (1.0, 0.9, 0.7))]


def rgbe(color):
    top = max(color)
    part, power = math.frexp(top)
    return bytes(int(c * part * 256.0 / top) for c in color) + bytes([power + 128])


def packed(row):
    out = bytearray([2, 2, len(row) // 4 >> 8, len(row) // 4 & 255])
    for channel in range(4):
        data = row[channel::4]
        at = 0
        while at < len(data):
            run = 1
            while at + run < len(data) and run < 127 and data[at + run] == data[at]:
                run += 1
            if run > 2:
                out += bytes([128 + run, data[at]])
                at += run
                continue
            start = at
            while at < len(data) and at - start < 128 and data[at:at + 3] != data[at:at + 1] * 3:
                at += 1
            out += bytes([at - start]) + data[start:at]
    return bytes(out)


def photo(flat, runs):
    rows = [b"".join(rgbe(light((x + 0.5) / WIDTH, (y + 0.5) / (WIDTH // 2))) for x in range(WIDTH)) for y in range(WIDTH // 2)]
    head = f"#?RADIANCE\nSOFTWARE=test\nFORMAT=32-bit_rle_rgbe\n\n-Y {WIDTH // 2} +X {WIDTH}\n".encode()
    flat.write_bytes(head + b"".join(rows))
    runs.write_bytes(head + b"".join(packed(row) for row in rows))


def ball(path, look, extensions=()):
    out = assets.Builder()
    profile = [(math.sin(k * math.pi / 32), -math.cos(k * math.pi / 32)) for k in range(33)]
    p, _, t, i = assets.lathe(profile, 64)
    mesh = {"primitives": [{
        "attributes": {"POSITION": out.add(p, "f", "VEC3", True), "NORMAL": out.add(p, "f", "VEC3"), "TEXCOORD_0": out.add(t, "f", "VEC2")},
        "indices": out.add(i, "I", "SCALAR"),
        "material": 0,
    }]}
    path.write_bytes(out.finish([mesh], [look], extensions=extensions))


def models(folder):
    folder.mkdir(parents=True, exist_ok=True)
    paint = assets.material("paint", (0.27, 0.007, 0.007), 0.0, 0.5)
    paint["extensions"] = {"KHR_materials_clearcoat": {"clearcoatFactor": 1.0, "clearcoatRoughnessFactor": 0.1}}
    ball(folder / "coat.glb", paint, ["KHR_materials_clearcoat"])
    ball(folder / "steel.glb", assets.material("steel", (0.58, 0.61, 0.64), 1.0, 0.2))
