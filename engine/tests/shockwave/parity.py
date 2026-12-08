from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[3]


def shader(path):
    text = (ROOT / path).read_text()
    return "\n".join(line.split("\\\\", 1)[1] for line in text.splitlines() if "\\\\" in line) if path.endswith(".kizu") else text


def body(text, name):
    at = text.index(name + "(")
    start = text.index("{", at)
    depth = 1
    end = start + 1
    while depth:
        depth += (text[end] == "{") - (text[end] == "}")
        end += 1
    value = text[start:end]
    value = value.replace("lerp(", "mix(").replace("atan2(", "atan(")
    value = re.sub(r"vec([234])", r"float\1", value)
    return re.sub(r"\s+", "", value)


def check():
    paths = ["engine/kizu/engine/mac_gpu.kizu", "engine/kizu/engine/win_gpu.kizu", "engine/web/look.js"]
    sources = [shader(p) for p in paths]
    expected = body(sources[0], "shockwave_wave")
    for path, source in zip(paths[1:], sources[1:]):
        assert body(source, "shockwave_wave") == expected, ("shockwave_wave", path)
    print("shockwave MSL/HLSL/GLSL formula parity: PASS")


if __name__ == "__main__":
    check()
