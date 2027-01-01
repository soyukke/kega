#!/usr/bin/env python3
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
ENGINE = ROOT / "engine" / "kizu" / "engine"
IDS_FILE = ENGINE / "ids.kizu"
WEB = ROOT / "engine" / "web"
ROBLOX = ROOT / "engine" / "roblox"

FN_RE = re.compile(r"pub\s+fn\s+((?:note|event|feature)_[a-z0-9_]+)\(\)\s*->\s*i64\s*\{([^}]*)\}", re.S)
RET_RE = re.compile(r"^\s*return\s+(-?\d+);\s*$")
CONST_RE = re.compile(r"\b((?:NOTE|EVENT|FEATURE)_[A-Z0-9_]+)\s*=\s*(-?\d+)\b")


def main() -> int:
    errors = []
    groups = {"note_": {}, "event_": {}, "feature_": {}}
    by_name = {}

    for path in sorted(ENGINE.glob("*.kizu")):
        text = path.read_text(encoding="utf-8")
        for m in FN_RE.finditer(text):
            fname, body = m.group(1), m.group(2)
            if path != IDS_FILE:
                errors.append(f"{path.name}: {fname} must be defined in ids.kizu (single registry)")
                continue
            rm = RET_RE.match(body)
            if not rm:
                errors.append(f"ids.kizu: {fname} must return an integer literal")
                continue
            val = int(rm.group(1))
            prefix = next(p for p in groups if fname.startswith(p))
            if val in groups[prefix]:
                errors.append(f"ids.kizu: duplicate {prefix}* id {val}: {groups[prefix][val]} and {fname}")
            else:
                groups[prefix][val] = fname
            if prefix == "feature_" and (val <= 0 or (val & (val - 1)) != 0):
                errors.append(f"ids.kizu: {fname} = {val} is not a single bit")
            by_name[fname] = val

    for base in (WEB, ROBLOX):
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or "vendor" in path.parts:
                continue
            if path.suffix not in (".js", ".mjs", ".luau"):
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            for m in CONST_RE.finditer(text):
                cname, val = m.group(1), int(m.group(2))
                kname = cname.lower()
                if kname in by_name and by_name[kname] != val:
                    want = by_name[kname]
                    rel = path.relative_to(ROOT)
                    errors.append(f"{rel}: {cname}={val} disagrees with ids.kizu:{kname}={want}")

    if errors:
        for err in errors:
            print(f"ids_unique: {err}", file=sys.stderr)
        return 1
    counts = ", ".join(f"{p[:-1]}={len(t)}" for p, t in groups.items())
    print(f"ids_unique: ok ({counts})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
