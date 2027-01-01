"""Compile game shader blocks into a private Kizu package and the game's Web host."""
import json
import os
import re
import shutil
import sys
from pathlib import Path


CLOSING = {")": "(", "]": "[", "}": "{"}
WORDS = set("if else for while do switch case default break continue const true false".split())
TYPES = set("float int uint bool vec2 vec3 vec4".split())
CALLS = set(
    "abs acos asin atan ceil clamp cos cosh cross dFdx dFdy distance dot exp exp2 faceforward floor fract fwidth inversesqrt isinf isnan length log log2 "
    "max min mix mod modf normalize pow reflect refract round sign sin sinh smoothstep sqrt step tan tanh trunc".split()
)
PASSED = {
    "surface": set("p rgb localPos worldPos meshUV normalDir viewDir".split()),
    "material": set("p baseColor normalDir roughness metallic materialAO localPos worldPos meshUV viewDir".split()),
    "post": set("p rgb uv pixel depth motion normalDir".split()),
}
READS = {"surface": {"behindAt", "behindDepthAt", "screenAt"}, "material": set(), "post": {"colorAt", "depthAt"}}
INSTEAD = (
    ("saturate", "clamp(x, 0.0, 1.0)"),
    ("lerp", "mix(a, b, t)"),
    ("frac", "fract(x)"),
    ("fmod", "mod(x, y)"),
    ("atan2", "atan(y, x)"),
    ("rsqrt", "inversesqrt(x)"),
    ("ddx|dfdx", "dFdx(x)"),
    ("ddy|dfdy", "dFdy(x)"),
    ("rcp", "1.0 / x"),
    ("mad|fma", "a * b + c"),
    ("log10", "log(x) * 0.4342945"),
    ("rint|roundEven", "round(x)"),
    ("radians", "x * 0.0174533"),
    ("degrees", "x * 57.29578"),
    ("half|double", "float"),
    ("(?:float|half)([234])", r"vec\1"),
    ("mul|mat[234](?:x[234])?|float[234]x[234]", "dot(row, v) for each component"),
    ("[biu]vec[234]|(?:bool|int|uint)[234]", "one int, uint or bool for each component"),
    ("any|all|not|(?:less|greater)Than(?:Equal)?|equal|notEqual", "a comparison of each component, joined with && or ||"),
    (r"texture\w*|texelFetch", "the values kega passes in (pictures cannot be read here)"),
    ("return|discard", "if (...) { } around the rest"),
)
NAMES = {
    "web": {},
    "mac": {"vec2": "float2", "vec3": "float3", "vec4": "float4", "dFdx": "dfdx", "dFdy": "dfdy", "inversesqrt": "rsqrt"},
    "win": {"vec2": "float2", "vec3": "float3", "vec4": "float4", "dFdx": "ddx", "dFdy": "ddy", "inversesqrt": "rsqrt", "mix": "lerp", "fract": "frac"},
}
CALL = re.compile(r"(?<![\w.])([A-Za-z_]\w*)\s*\(", re.ASCII)
TOKEN = re.compile(
    r"(?P<number>0[xX][0-9a-fA-F]+[uU]?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[fFuU]?)"
    r"|(?P<part>\.\s*[A-Za-z_]\w*)|(?P<call>[A-Za-z_]\w*)(?=\s*\()|(?P<name>[A-Za-z_]\w*)|(?P<mark>\S)",
    re.ASCII,
)


def declared(tokens):
    own = set()
    for at, token in enumerate(tokens):
        if token.lastgroup != "name" or token[0] not in TYPES:
            continue
        depth, fresh = 0, True
        for token in tokens[at + 1:]:
            if fresh and token.lastgroup == "name":
                own.add(token[0])
            depth += (token[0] in "([") - (token[0] in ")]")
            if depth < 0 or token[0] == ";":
                break
            fresh = depth == 0 and token[0] == ","
    return own


def problem(kind, own, group, text, follower):
    if group == "part" and not re.fullmatch(r"\.\s*(?:[xyzw]{1,4}|[rgba]{1,4})", text):
        return f"{text} does not work on every target; use .xyzw or .rgba"
    if group not in ("call", "name"):
        return None
    if group == "name" and text in own & (WORDS | TYPES | PASSED[kind] | READS[kind]):
        return f"'{text}' already means something here; choose another name"
    if group == "name" and text in TYPES:
        return None if follower in ("name", "call") else f"use {text}(x) to convert, and fill an array one element at a time"
    if text in (WORDS | TYPES | CALLS | READS[kind] if group == "call" else WORDS | PASSED[kind] | own):
        return None
    for pattern, other in INSTEAD:
        if match := re.fullmatch(pattern, text):
            return f"'{text}' does not work on every target (GLSL ES 3.0, Metal, HLSL); use {match.expand(other)}"
    if group == "call":
        return f"'{text}' is not a function every target has, and a block cannot define one; it can call {' '.join(sorted(CALLS | READS[kind]))}"
    return f"'{text}' is not declared; kega passes {' '.join(sorted(PASSED[kind]))} to .{kind}, and a game passes its own values through p"


def unfinished(tokens):
    words, inside, starts, opens = [token[0] for token in tokens], [], {}, False
    for at, word in enumerate(words):
        ends = word in ("case", "default")
        if word == "switch":
            opens = True
        elif word == "{":
            inside.append((at, opens))
            opens = False
        elif word == "}":
            starts[at], ends = inside.pop()
        if not ends:
            continue
        last = at - 1
        while words[last] == "}" and words[starts[last] - 1] in "{;}:":
            last -= 1
        if words[last] not in "{:" and (words[last - 1:last + 1] != ["break", ";"] or words[last - 2] not in "{;}:"):
            return at
    return -1


def check_words(name, kind, body):
    tokens = list(TOKEN.finditer(body))
    own = declared(tokens)
    late = unfinished(tokens)
    for at, token in enumerate(tokens):
        follower = tokens[at + 1].lastgroup if at + 1 < len(tokens) else None
        why = "the case above does not end with break; HLSL needs it in every case, the last one too" if at == late else problem(kind, own, token.lastgroup, token[0], follower)
        if why:
            number = body.count("\n", 0, token.start()) + 1
            raise SystemExit(f"shaders/{name}:{number}: {why}")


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
        body = re.sub(r"//[^\n]*|/\*.*?\*/", lambda match: " " + "\n" * match[0].count("\n"), path.read_text(encoding="utf8"), flags=re.S)
        stack = []
        for number, line in enumerate(body.splitlines(), 1):
            if re.search(r"[^\w\s.+*/<>=!?&|,;:(){}\[\]%-]", line, re.ASCII):
                raise SystemExit(f"shaders/{path.name}:{number}: unsupported shader statement")
            for ch in line:
                if ch in "([{":
                    stack.append(ch)
                if ch in CLOSING and (not stack or stack.pop() != CLOSING[ch]):
                    raise SystemExit(f"shaders/{path.name}:{number}: unmatched {ch}")
        output = "(?:baseColor|normalDir|roughness|metallic|materialAO)" if kind == "material" else "rgb"
        if stack or not re.search(r"\b" + output + r"(?:\.[rgbxyz]+)?\s*[+*/-]?=(?!=)", body) or not body.rstrip().endswith((";", "}")):
            raise SystemExit(f"shaders/{path.name}: check brackets and assign a shader output with a terminating ';'")
        check_words(path.name, kind, body)
        blocks[kind][int(path.stem)] = body
    for key in blocks["material"]:
        blocks["surface"].setdefault(key, "")
    return blocks


def reads_behind(body):
    return bool(re.search(r"\b(behindAt|behindDepthAt|screenAt)\b", body))


def arguments(body, start):
    parts, depth, at = [], 0, start
    for end in range(start, len(body)):
        ch = body[end]
        if depth == 0 and ch in ",)":
            parts.append(body[at:end])
            at = end + 1
            if ch == ")":
                return parts, at
        depth += (ch in "([") - (ch in ")]")


def rewritten(body, target):
    out, at = "", 0
    while match := CALL.search(body, at):
        parts, end = arguments(body, match.end())
        parts = [rewritten(part, target) for part in parts]
        out += body[at:match.start()]
        at = end
        call = match[0] + ",".join(parts) + ")"
        # WHY: the WebGL window counts y upward; Metal, D3D11 and uv count it downward.
        if target == "web":
            out += f"(-{call})" if match[1] == "dFdy" else call
        elif match[1] == "mod" and len(parts) == 2:
            x, y = (" ".join(part.split()) for part in parts)
            out += f"(({parts[0]}) - ({parts[1]}) * floor(({x}) / ({y})))"
        elif match[1] == "atan" and len(parts) == 2:
            out += f"atan2({','.join(parts)})"
        elif target == "win" and len(parts) == 1 and re.fullmatch("vec[234]", match[1]):
            out += f"(({NAMES['win'][match[1]]})({parts[0]}))"
        else:
            out += call
    return out + body[at:]


def translated(body, target):
    # WHY: a free name in one language is reserved in another (line, sample, half) or read by a host's macro (size, rect, u), so declared names get a prefix.
    own = declared(list(TOKEN.finditer(body)))
    body = rewritten(body, target)

    def put(match):
        if match["name"] in own:
            return f"own{match['name']}"
        return NAMES[target].get(match["call"] or match["name"], match[0])

    return TOKEN.sub(put, body)


def dispatch(blocks, kind, target):
    lines = []
    matched = None
    if target == "win" and kind == "material" and blocks:
        matched = "kegaMaterialMatched"
        lines.append(f"bool {matched} = false;")
    for index, (key, body) in enumerate(blocks.items()):
        branch = "else if" if matched and index else "if"
        lines.append(f"{branch} (shaderId == {key}) {{")
        lines.extend([f"#line 1 {key}" if target == "web" else f'#line 1 "shaders/{key}.{kind}"', translated(body, target)])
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
