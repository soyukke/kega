#!/usr/bin/env python3
"""ゲームのシェーダーの語の検査 (tools/shaders.py)。GLSL ES 3.0・Metal・HLSL のどれかで通らない関数・型・名前を、どの的の build でも行と代わりの書き方つきで断るか、
予約語の変数名と mod・atan・inversesqrt・dFdy を的の言葉に直すかを、GPU なしで見る。3 つの言語の本物のコンパイラで通ることと絵は engine/tests/shaders (5.post) が見る。"""

import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import shaders

TARGETS = ("web", "mac", "win")
REFUSED = [
    ("surface", "float a = p.x;\nrgb *= saturate(a);", 2, "saturate", "clamp(x, 0.0, 1.0)"),
    ("surface", "rgb = lerp(rgb, vec3(1.0), p.x);", 1, "lerp", "mix(a, b, t)"),
    ("surface", "rgb = frac(rgb);", 1, "frac", "fract(x)"),
    ("surface", "rgb *= fmod(meshUV.x, 1.0);", 1, "fmod", "mod(x, y)"),
    ("surface", "rgb *= atan2(meshUV.y, meshUV.x);", 1, "atan2", "atan(y, x)"),
    ("surface", "rgb *= rsqrt(p.x);", 1, "rsqrt", "inversesqrt(x)"),
    ("surface", "rgb *= ddx(p.x) + 1.0;", 1, "ddx", "dFdx(x)"),
    ("surface", "rgb *= dfdy(p.x) + 1.0;", 1, "dfdy", "dFdy(x)"),
    ("surface", "rgb *= rcp(p.x);", 1, "rcp", "1.0 / x"),
    ("surface", "rgb = mad(rgb, rgb, rgb);", 1, "mad", "a * b + c"),
    ("surface", "rgb *= log10(p.x);", 1, "log10", "log(x) * 0.4342945"),
    ("surface", "rgb *= roundEven(p.x);", 1, "roundEven", "round(x)"),
    ("surface", "rgb *= sin(radians(p.x));", 1, "radians", "x * 0.0174533"),
    ("surface", "rgb *= degrees(p.x);", 1, "degrees", "x * 57.29578"),
    ("surface", "half a = p.x;\nrgb *= a;", 1, "half", "float"),
    ("surface", "rgb = float3(1.0, 0.0, 0.0);", 1, "float3", "vec3"),
    ("surface", "\n\nmat3 turn = mat3(1.0);\nrgb = turn * rgb;", 3, "mat3", "dot(row, v)"),
    ("surface", "ivec2 cell = ivec2(meshUV);\nrgb *= float(cell.x);", 1, "ivec2", "one int, uint or bool"),
    ("surface", "if (any(lessThan(meshUV, vec2(0.0)))) { rgb = vec3(0.0); }", 1, "any", "&& or ||"),
    ("surface", "/* two\nlines */ rgb = texture(map, meshUV).rgb;", 2, "texture", "pictures cannot be read here"),
    ("surface", "rgb = vec3(1.0);\nif (p.x > 0.0) return;", 2, "return", "if (...) { }"),
    ("surface", "float hash(vec2 q) { rgb.x = q.x; }\nrgb *= hash(meshUV);", 1, "hash", "a block cannot define one"),
    ("surface", "rgb *= PI;", 1, "PI", "is not declared"),
    ("surface", "rgb *= depth;", 1, "depth", "is not declared"),
    ("post", "rgb *= meshUV.x;", 1, "meshUV", "is not declared"),
    ("material", "baseColor = behindAt(meshUV);", 1, "behindAt", "not a function every target has"),
    ("post", "vec2 uv = uv * 2.0;\nrgb.rg = uv;", 1, "uv", "choose another name"),
    ("surface", "float int = 1.0;\nrgb *= int;", 1, "int", "choose another name"),
    ("surface", "rgb.rg = meshUV.st;", 1, ".st", ".xyzw or .rgba"),
    ("surface", "int k = 2;\nrgb *= (float)k;", 2, "float", "use float(x) to convert"),
    ("surface", "float k[2] = float[2](0.0, 1.0);\nrgb *= k[1];", 1, "float", "one element at a time"),
    ("surface", "switch (int(p.x)) {\ncase 0: rgb.r = 1.0;\ncase 1: rgb.g = 1.0; break;\n}", 3, "case", "does not end with break"),
    ("surface", "switch (int(p.x)) {\ncase 0: { rgb.r = 1.0; break; }\ndefault: rgb.g = 1.0;\n}", 4, "case", "does not end with break"),
    ("surface", "switch (int(p.x)) {\ncase 0: if (p.y > 0.0) { rgb.r = 1.0; break; }\ndefault: break;\n}", 3, "case", "does not end with break"),
    ("surface", "switch (int(p.x)) {\ncase 0: if (p.y > 0.0) break;\ndefault: break;\n}\nrgb.r = 1.0;", 3, "case", "does not end with break"),
]
SWITCH = """
switch (int(p.x)) {
case 0:
case 1: { if (p.y > 0.0) { rgb.r = 1.0; } } break;
case 2: { rgb.g = 1.0; break; }
case 3: switch (int(p.y)) { case 0: break; default: { rgb = vec3(0.0); } break; } break;
default: for (int k = 0; k < 3; k++) { if (k > 1) { break; } rgb.b += 0.1; } break;
}
"""
RESERVED = """
line point triangle lineadj triangleadj linear matrix vector pass technique string texture sampler snorm unorm shared centroid uniform interface cbuffer tbuffer groupshared
nointerpolation noperspective packoffset row_major column_major stateblock compile Buffer Texture2D texture2D
sample half input output fixed flat smooth varying attribute layout precision highp mediump lowp invariant patch subroutine resource coherent volatile restrict readonly writeonly
common partition active filter superp image2D namespace using union enum typedef template this goto inline noinline public static extern external long short double unsigned mat3 ivec2 bvec2 uvec2
constant device thread threadgroup kernel vertex fragment auto class new delete operator private protected register friend virtual explicit export mutable try catch throw typename
and or not xor bitand bitor compl char signed wchar_t nullptr constexpr decltype noexcept alignas alignof asm
u seen behind size rect source even stage planes PI EPSILON saturate step mix mod noise
""".split()


def blocks_of(kind, text):
    with tempfile.TemporaryDirectory(prefix="kega-shader-words-") as tmp:
        folder = Path(tmp) / "shaders"
        folder.mkdir()
        (folder / f"1.{kind}").write_text(text, encoding="utf-8")
        return shaders.read_blocks(Path(tmp))


def check_refused():
    for kind, text, line, word, hint in REFUSED:
        try:
            blocks_of(kind, text)
        except SystemExit as error:
            assert str(error).startswith(f"shaders/1.{kind}:{line}: ") and word in str(error) and hint in str(error), (text, str(error))
        else:
            raise AssertionError(f"accepted: {text}")
    blocks_of("surface", SWITCH)


def check_names():
    for word in RESERVED:
        text = f"float {word} = p.x, other = 1.0;\nfor (int k = 0; k < 2; k++) {{ {word} += other; }}\nrgb = vec3({word}) + step(0.5, rgb.x);"
        blocks = blocks_of("surface", text)
        for target in TARGETS:
            made = re.sub(r"(?m)^#line .*$", "", shaders.dispatch(blocks["surface"], "surface", target))
            left = [match[0] for match in shaders.TOKEN.finditer(made) if match["name"] in (word, "other", "k")]
            assert not left, f"{target}: {left} stays in {made}"
            assert "step(0.5, rgb.x)" in made and "p.x" in made, made


def check_functions():
    made = {target: shaders.translated("rgb = vec3(mod(a.x,\n b), atan(c, a.y), atan(c)) * inversesqrt(vec3(c)) * fract(mix(a, b, c)) -dFdy(dFdx(c));", target) for target in TARGETS}
    assert made["web"] == "rgb = vec3(mod(a.x,\n b), atan(c, a.y), atan(c)) * inversesqrt(vec3(c)) * fract(mix(a, b, c)) -(-dFdy(dFdx(c)));", made["web"]
    whole = "((a.x) - (\n b) * floor((a.x) / (b)))"
    assert made["mac"] == f"rgb = float3({whole}, atan2(c, a.y), atan(c)) * rsqrt(float3(c)) * fract(mix(a, b, c)) -dfdy(dfdx(c));", made["mac"]
    assert made["win"] == f"rgb = float3({whole}, atan2(c, a.y), atan(c)) * rsqrt(((float3)(c))) * frac(lerp(a, b, c)) -ddy(ddx(c));", made["win"]
    for x, y in ((-0.25, 1.0), (-7.0, 3.0), (-3.0, 1.5), (5.5, 2.0), (5.5, -2.0)):
        for target in ("mac", "win"):
            assert eval(shaders.translated("mod(x, y)", target), {"floor": lambda v: v // 1, "x": x, "y": y}) == x % y, (x, y)
    assert shaders.translated("vec3(vec2(1.0).x)", "win") == "((float3)(((float2)(1.0)).x))"
    assert shaders.translated("vec3(f(a, b)).xy", "win") == "((float3)(f(a, b))).xy"
    sample = (ROOT / "engine/tests/shaders/shaders/5.post").read_text(encoding="utf-8")
    called = {match["call"] for match in shaders.TOKEN.finditer(sample)}
    assert shaders.CALLS <= called, f"engine/tests/shaders/shaders/5.post does not call {shaders.CALLS - called}"


def main():
    check_refused()
    check_names()
    check_functions()
    print(f"shader_words: {len(REFUSED)} refused, {len(RESERVED)} names renamed")


if __name__ == "__main__":
    main()
