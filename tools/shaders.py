"""Compile game shader blocks into a private Kizu package and the game's Web host."""
import json
import os
import re
import shutil
import sys
from pathlib import Path


CLOSING = {")": "(", "]": "[", "}": "{"}


def read_blocks(game):
    blocks = {"surface": {}, "material": {}, "post": {}}
    for path in sorted((game / "shaders").glob("*")):
        kind = path.suffix[1:]
        if path.name.startswith(".") or kind not in blocks:
            continue
        if not re.fullmatch(r"[1-9][0-9]{0,3}", path.stem):
            raise SystemExit(f"shaders/{path.name}: use an ID from 1 to 9999")
        if not path.is_file():
            raise SystemExit(f"shaders/{path.name}: expected a file")
        body = re.sub(r"//[^\n]*", "", path.read_text(encoding="utf8"))
        stack = []
        for number, line in enumerate(body.splitlines(), 1):
            if re.search(r'[^\w\s.+*/<>=!?&|,;:(){}\[\]%-]|\b(return|discard)\b', line, re.ASCII):
                raise SystemExit(f"shaders/{path.name}:{number}: unsupported shader statement")
            for ch in line:
                if ch in "([{":
                    stack.append(ch)
                if ch in CLOSING and (not stack or stack.pop() != CLOSING[ch]):
                    raise SystemExit(f"shaders/{path.name}:{number}: unmatched {ch}")
        output = "(?:baseColor|normalDir|roughness|metallic|materialAO)" if kind == "material" else "rgb"
        if stack or not re.search(r"\b" + output + r"(?:\.[rgbxyz]+)?\s*[+*/-]?=(?!=)", body) or not body.rstrip().endswith((";", "}")):
            raise SystemExit(f"shaders/{path.name}: check brackets and assign a shader output with a terminating ';'")
        blocks[kind][int(path.stem)] = body
    for key in blocks["material"]:
        blocks["surface"].setdefault(key, "")
    return blocks


def reads_behind(body):
    return bool(re.search(r"\b(behindAt|behindDepthAt|screenAt)\b", body))


def hlsl_vectors(body):
    pattern = re.compile(r"\bvec([234])\s*\(")
    pos = 0
    while True:
        match = pattern.search(body, pos)
        if not match:
            return body
        depth = 1
        has_comma = False
        end = -1
        for i in range(match.end(), len(body)):
            ch = body[i]
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    end = i
                    break
            elif ch == "," and depth == 1:
                has_comma = True
        if end >= 0 and not has_comma:
            inner = hlsl_vectors(body[match.end():end])
            replacement = f"((float{match[1]})({inner}))"
            body = body[:match.start()] + replacement + body[end + 1:]
            pos = match.start() + len(replacement)
        else:
            pos = match.end()


def dispatch(blocks, kind, target):
    lines = []
    matched = None
    if target == "win" and kind == "material" and blocks:
        matched = "kegaMaterialMatched"
        names = set(re.findall(r"\b\w+\b", "\n".join(blocks.values())))
        while matched in names:
            matched += "_"
        lines.append(f"bool {matched} = false;")
    for index, (key, body) in enumerate(blocks.items()):
        branch = "else if" if matched and index else "if"
        lines.append(f"{branch} (shaderId == {key}) {{")
        if target == "win":
            body = hlsl_vectors(body)
        if target != "web":
            body = re.sub(r"\bvec([234])\b", r"float\1", body)
            body = re.sub(r"\bdFdx\b", "ddx" if target == "win" else "dfdx", body)
            body = re.sub(r"\bdFdy\b", "ddy" if target == "win" else "dfdy", body)
            if target == "win":
                body = re.sub(r"\bmix\b", "lerp", body)
                body = re.sub(r"\bfract\b", "frac", body)
        lines.extend([f"#line 1 {key}" if target == "web" else f'#line 1 "shaders/{key}.{kind}"', body])
        if matched:
            lines.append(f"{matched} = true; }}")
        else:
            lines.append("return true; }" if kind == "material" else "}")
    if matched:
        lines.append(f"return {matched};")
    return "\n".join(lines)


def extract_win_hlsl(source):
    match = re.search(r"fn win_shader_source\(\) -> \[\]u8 \{\s*return\n(.*?)\n\s*;\s*\}", source, re.S)
    if not match:
        raise SystemExit("shaders: win_shader_source() not found in win_gpu.kizu")
    lines = []
    for raw in match.group(1).splitlines():
        stripped = raw.lstrip()
        if not stripped.startswith(r"\\"):
            raise SystemExit(f"shaders: unexpected win_shader_source() line: {raw!r}")
        lines.append(stripped[2:])
    return "\n".join(lines).encode("utf-8")


def fnv1a_64(data):
    h = 14695981039346656037
    for b in data:
        h = ((h ^ b) * 1099511628211) & 0xFFFFFFFFFFFFFFFF
    return h


def replace(text, marker, value):
    if text.count(marker) != 1:
        raise SystemExit(f"shader template missing or ambiguous: {marker}")
    return text.replace(marker, value)


def inject_blocks(source, blocks, target):
    prefix = " " * 8 + r"\\"
    for kind, entries in blocks.items():
        if not entries:
            continue
        marker = prefix + "// GAME_" + kind.upper()
        if target == "win" and kind == "material":
            marker += "\n" + prefix + "  return false;"
        lines = dispatch(entries, kind, target).splitlines()
        source = replace(source, marker, "\n".join(prefix + line for line in lines))
    return source


def prepare(game, out):
    blocks = read_blocks(game)
    out.mkdir()
    engine = Path(__file__).resolve().parents[1] / "engine/kizu"
    if (game / "src").is_dir():
        # WHY: @embed_file refuses a path whose real place is outside the package, so src is a copy.
        shutil.copytree(game / "src", out / "src")
    toml = (game / "kizu.toml").read_text(encoding="utf-8")

    def relocate(match):
        path = (game / match[1]).resolve()
        if path == engine:
            return '"shader_modules"'
        return json.dumps(os.path.relpath(path, out.resolve()), ensure_ascii=False)

    def paths(match):
        return re.sub(r'"([^"]+)"', relocate, match[0])

    toml = re.sub(r'(?m)^\s*paths\s*=\s*\[[^\]]*\]', paths, toml)
    if '"shader_modules"' not in toml:
        raise SystemExit("shaders: include engine/kizu in [modules] paths")
    (out / "kizu.toml").write_text(toml, encoding="utf-8")
    module = out / "shader_modules/engine"
    shutil.copytree(engine / "engine", module)
    registry = module / "shaders.kizu"
    tests = []
    for kind, entries in blocks.items():
        if kind == "material":
            continue
        for key, body in entries.items():
            depth = bool(re.search(r"\b(depth|depthAt|normalDir)\b", body))
            motion = bool(re.search(r"\bmotion\b", body))
            inputs = int(reads_behind(body)) if kind == "surface" else int(depth) + 2 * int(motion)
            test = "surface" if kind == "surface" else "!surface"
            tests.append(f"    if {test} and id == {key} {{ return {inputs}; }}")
    marker = "    // WHY: GAME_INPUTS is filled only in the temporary build package."
    registry.write_text(replace(registry.read_text(encoding="utf-8"), marker, "\n".join(tests)), encoding="utf-8")
    for target in ("mac", "win"):
        path = module / f"{target}_gpu.kizu"
        source = path.read_text(encoding="utf-8")
        if target == "win" and (blocks["surface"] or blocks["post"]):
            base_fnv = fnv1a_64(extract_win_hlsl(source))
            fnv_expr = f"    return (cast<u64>({base_fnv >> 32}) << 32) | cast<u64>({base_fnv & 0xFFFFFFFF});"
            source = replace(
                source,
                "    // WHY: GAME_DXBC_FNV is filled only in the temporary build package when game shaders are injected.\n    return 0;",
                fnv_expr,
            )
            if blocks["surface"]:
                source = replace(
                    source,
                    "    // WHY: GAME_HAS_SURFACE is filled only in the temporary build package when surface shaders are injected.\n    return false;",
                    "    return true;",
                )
            if blocks["post"]:
                source = replace(
                    source,
                    "    // WHY: GAME_HAS_POST is filled only in the temporary build package when post shaders are injected.\n    return false;",
                    "    return true;",
                )
        path.write_text(inject_blocks(source, blocks, target), encoding="utf-8")


def web(game):
    blocks = read_blocks(game)
    if not any(blocks.values()):
        return
    path = game / "web/engine/look.js"
    source = path.read_text(encoding="utf-8")
    for kind, entries in blocks.items():
        source = replace(source, f'const GAME_{kind.upper()} = "";',
                         f'const GAME_{kind.upper()} = {json.dumps(dispatch(entries, kind, "web"))};')
    late = [key for key, body in blocks["surface"].items() if reads_behind(body)]
    source = replace(source, "const GAME_BEHIND = [];", f"const GAME_BEHIND = {json.dumps(late)};")
    path.write_text(source, encoding="utf-8")


if __name__ == "__main__":
    command, folder, *args = sys.argv[1:]
    if command == "web":
        web(Path(folder))
    elif command == "prepare":
        prepare(Path(folder), Path(args[0]))
