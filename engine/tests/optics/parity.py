"""Compare the film kernel after accounting for texture APIs and Web's inverted UVs."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def kernel(path):
    text = (ROOT / path).read_text().replace("\\\\", "")
    start = text.index("glass_settings = ")
    end = text.index("col = clamp(col, 0.0, 1.0);", start)
    code = text[start:end].replace("u.", "").replace("[loop] ", "").replace("frac(", "fract(")
    code = re.sub(r"\bvec([234])\b", r"float\1", code).replace("sampleUv", "sample_uv")
    # Web renders to a stage-sized texture with its origin at the lower left.
    if path.endswith(".js"):
        code = code.replace("film_size = size;", "film_size = stage.zw;")
        code = code.replace("float2(sample_uv.x, 1.0 - sample_uv.y)", "dof_stage")
        code = code.replace("step_uv = float2(1.0, -1.0)", "step_uv = float2(1.0, 1.0)")
        code = code.replace("lo = float2(0.5) / size;", "lo = (stage.xy + 0.5) / size;")
        code = code.replace("hi = 1.0 - float2(0.5) / size;", "hi = (stage.xy + stage.zw - 0.5) / size;")
        code = code.replace("float2(vUv.x, 1.0 - vUv.y) * size", "uv * size - stage.xy")
    code = re.sub(r"film_depth\((?:seen, )?(\w+), size(?:, planes.xy)?\)", r"linearDepth(\1)", code)
    code = re.sub(r"(?:source\.sample|source_map\.SampleLevel)\(even, (\w+)(?:, 0\.0)?\)", r"texture2D(tDiffuse, \1)", code)
    return re.sub(r"\s+", "", code)


def check():
    expected = kernel("engine/kizu/engine/mac_gpu.kizu")
    for path in ("engine/kizu/engine/win_gpu.kizu", "engine/web/look.js"):
        if kernel(path) != expected:
            raise AssertionError(f"film lens shader diverges from Metal in {path}")
    print("film lens MSL/HLSL/GLSL formula parity: PASS")


if __name__ == "__main__":
    check()
