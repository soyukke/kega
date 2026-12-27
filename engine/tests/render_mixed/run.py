#!/usr/bin/env python3
import argparse
import concurrent.futures
import json
import os
import platform
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

import assets

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
KIZU = os.environ.get("KIZU", "kizu")
SCENES = ["mixed", "fleet", "dynamic", "hud", "effects", "textured", "labels"]
WARM = 40
MAC_LIMITS = {
    "mixed": {"draws": 900, "calls": 2800, "bytes": 65000},
    "fleet": {"draws": 750, "calls": 2400, "bytes": 65000},
    "dynamic": {"draws": 310, "calls": 850, "bytes": 65000},
    "hud": {"draws": 150, "calls": 420, "bytes": 65000},
    "effects": {"draws": 120, "calls": 450, "bytes": 65000},
    "textured": {"draws": 50, "calls": 310, "bytes": 65000},
    "labels": {"draws": 90, "calls": 270, "bytes": 65000},
}
WEB_LIMITS = {
    "mixed": {"draws": 550, "calls": 3300, "bytes": 2000000},
    "fleet": {"draws": 150, "calls": 950, "bytes": 450000},
    "dynamic": {"draws": 320, "calls": 1600, "bytes": 1600000},
    "hud": {"draws": 25, "calls": 270, "bytes": 10000},
    "effects": {"draws": 270, "calls": 2050, "bytes": 200000},
    "textured": {"draws": 65, "calls": 720, "bytes": 200000},
    "labels": {"draws": 25, "calls": 270, "bytes": 10000},
}

STRUCT_COPY = 65536
OPENING = {"host_widths_fill", "mac_shots_open_mode", "new_canvas", "new_frame", "open_gpu", "view_scene"}


def run(*args, **kwargs):
    done = subprocess.run([str(a) for a in args], capture_output=True, text=True, **kwargs)
    if done.returncode != 0:
        raise SystemExit(f"{' '.join(str(a) for a in args[:4])}\n{done.stdout[-3000:]}\n{done.stderr[-3000:]}")
    return done.stdout


def package(engine, folder, binding, extra=()):
    (folder / "src/scene").mkdir(parents=True)
    shutil.copytree(engine / "kizu/engine", folder / "src/engine")
    shutil.copy(HERE / "scene.kizu", folder / "src/scene/scene.kizu")
    shutil.copy(HERE / binding, folder / "src/main.kizu")
    for name in extra:
        shutil.copy(HERE / name, folder / "src/engine" / name)
    (folder / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    return folder


def build_mac(engine, work, raw):
    folder = work / "mac"
    package(engine, folder / "package", "native.kizu", ["meter.kizu"])
    shutil.copytree(raw / "images", folder / "probe-assets/images")
    run(sys.executable, ROOT / "tools/mesh.py", raw / "models", folder / "probe-assets/meshes")
    run(KIZU, "build", "--target", "native", "--opt", "-o", folder / "probe", folder / "package")
    return folder


def build_web(engine, work, raw):
    folder = work / "web"
    package(engine, work / "web-package", "web.kizu")
    folder.mkdir()
    run(KIZU, "build", "--target", "wasm32-browser", "--emit", "esm", "--opt", "-o", folder / "dist", work / "web-package")
    shutil.copytree(engine / "web", folder / "engine")
    shutil.copy(HERE / "index.html", folder)
    (folder / "engine/texts.txt").write_text("")
    (folder / "engine/images.txt").write_text("badge.png\n")
    for name in ("models", "images"):
        shutil.copytree(raw / name, folder / name)
    return folder


def unpack(commit, folder):
    folder.mkdir()
    packed = subprocess.run(["git", "-C", str(ROOT), "archive", commit, "engine/kizu/engine", "engine/web"], capture_output=True, check=True)
    subprocess.run(["tar", "-x", "-C", str(folder)], input=packed.stdout, check=True)
    return folder / "engine"


def mac_rows(folder, mode, which, frames):
    words = run(folder / "probe", mode, which, frames, cwd=folder).split()
    rows = []
    counts = {}
    at = 0
    while at < len(words):
        if words[at] == "frame":
            rows.append([int(n) / 1e6 for n in words[at + 1:at + 4]])
            at += 4
        elif words[at] in ("draws", "calls", "bytes", "heap"):
            counts.setdefault(words[at], []).append(int(words[at + 1]))
            at += 2
        else:
            at += 1
    return rows, {name: int(statistics.median(seen)) for name, seen in counts.items()}


def mac_counts(folder, which):
    return mac_rows(folder, "count", which, 24)[1]


def struct_copies(binary):
    found, name, size = {}, "", 0
    for line in run("xcrun", "otool", "-tvV", binary).splitlines():
        if line.startswith("_") and line.endswith(":"):
            name, size = line[:-1].rsplit("$3a", 1)[-1], 0
        elif low := re.search(r"\tmov\tx2, #0x([0-9a-f]+)$", line):
            size = int(low[1], 16)
        elif high := re.search(r"\tmovk\tx2, #0x([0-9a-f]+), lsl #16$", line):
            size |= int(high[1], 16) << 16
        elif line.endswith("_memcpy"):
            if size >= STRUCT_COPY:
                found[name] = max(found.get(name, 0), size)
            size = 0
    return found


def check_copies(binary):
    found = struct_copies(binary)
    assert "new_frame" in found, "struct copies: could not read the machine code"
    wrong = {name: size for name, size in found.items() if name not in OPENING}
    assert not wrong, f"copies a whole struct on the way to a frame; borrow it instead: {wrong}"
    print(f"mac: no function outside opening copies {STRUCT_COPY:,} bytes at once")


def browser(*args):
    run("node", HERE / "browser.cjs", *args)


def spread(values):
    ordered = sorted(values)
    pick = lambda part: ordered[min(len(ordered) - 1, int(len(ordered) * part))]
    return {"p50": round(pick(0.5), 4), "p95": round(pick(0.95), 4), "max": round(ordered[-1], 4)}


def calmest(rounds):
    return spread(min(rounds, key=statistics.median))


def time_mac(sides, which, frames, rounds):
    seen = {name: {"cpu": [], "gpu": [], "frame": []} for name in sides}
    for turn in range(rounds):
        for name in list(sides)[::1 if turn % 2 == 0 else -1]:
            rows = mac_rows(sides[name], "serial", which, frames + WARM)[0][WARM:]
            seen[name]["cpu"].append([row[0] for row in rows])
            seen[name]["gpu"].append([row[1] for row in rows])
            rows = mac_rows(sides[name], "piped", which, frames + WARM)[0][WARM:]
            seen[name]["frame"].append([row[2] for row in rows])
    return {name: {**{key: calmest(value) for key, value in seen[name].items()}, **mac_counts(sides[name], which)} for name in sides}


def time_web(sides, work, which, frames, rounds):
    seen = {name: {"cpu": [], "frame": [], "last": None, "heap": []} for name in sides}
    for turn in range(rounds):
        for name in list(sides)[::1 if turn % 2 == 0 else -1]:
            out = work / f"web-{name}-{which}.json"
            browser("time", sides[name], out, which, frames)
            last = json.loads(out.read_text())
            seen[name]["cpu"].append([row[0] for row in last["seen"]])
            seen[name]["frame"].append([row[1] for row in last["seen"]])
            seen[name]["heap"] += [row[2] for row in last["seen"] if row[2] > 0]
            seen[name]["last"] = last
    return {
        name: {
            "cpu": calmest(value["cpu"]),
            "frame": calmest(value["frame"]),
            **{key: value["last"][key] for key in ("draws", "calls", "bytes")},
            "heap": int(statistics.median(value["heap"])) if value["heap"] else 0,
        }
        for name, value in seen.items()
    }


def same_pictures(one, other, label):
    names = sorted(path.name for path in one.glob("*.raw"))
    assert len(names) == len(SCENES) * 3, (label, names)
    wrong = [name for name in names if (one / name).read_bytes() != (other / name).read_bytes()]
    assert not wrong, f"{label}: pictures differ from the base: {', '.join(wrong)}"
    print(f"{label}: {len(names)} pictures are the same to the byte")


def show(host, scene, got):
    for side, row in got.items():
        cells = [f"{key} {row[key]['p50']:.3f}/{row[key]['p95']:.3f}/{row[key]['max']:.3f}" for key in ("cpu", "gpu", "frame") if key in row]
        cells += [f"{key} {row[key]:,}" for key in ("draws", "calls", "bytes", "heap")]
        print(f"{host:3s} {scene:8s} {side:5s} {'  '.join(cells)}", flush=True)


def check(host, scene, counts, limits):
    print(f"{host} {scene}: " + ", ".join(f"{key} {counts[key]:,} (<= {limit:,})" for key, limit in limits.items()))
    over = [key for key, limit in limits.items() if counts[key] > limit]
    assert not over, f"{host} {scene}: {', '.join(over)} over the budget"
    assert counts["draws"] > 0, f"{host} {scene}: nothing was drawn"


def main():
    parser = argparse.ArgumentParser(description="Draw neutral mixed scenes and check that one frame stays within the draw, call and upload budgets.")
    parser.add_argument("--time", action="store_true", help="print p50/p95/max of the CPU, GPU and frame times (ms) and the counts per frame instead")
    parser.add_argument("--base", help="also build the scenes with the engine of this commit: every picture must match to the byte, and --time takes turns")
    parser.add_argument("--scenes", default=",".join(SCENES))
    parser.add_argument("--frames", type=int, default=240)
    parser.add_argument("--rounds", type=int, default=3, help="the round with the lowest median counts")
    parser.add_argument("--out", help="folder for render_mixed.json (with --time)")
    parser.add_argument("--no-web", action="store_true")
    args = parser.parse_args()
    wanted = [SCENES.index(name) for name in args.scenes.split(",")]
    mac = sys.platform == "darwin"
    web = not args.no_web
    with tempfile.TemporaryDirectory(prefix="kega-render-mixed-") as temp:
        work = Path(temp)
        raw = work / "raw"
        assets.write(raw)
        engines = {"new": ROOT / "engine"}
        if args.base:
            engines = {"base": unpack(args.base, work / "base-tree"), **engines}
        for name in engines:
            (work / name).mkdir()
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            macs = {name: pool.submit(build_mac, engine, work / name, raw) for name, engine in engines.items() if mac}
            webs = {name: pool.submit(build_web, engine, work / name, raw) for name, engine in engines.items() if web}
            macs = {name: job.result() for name, job in macs.items()}
            webs = {name: job.result() for name, job in webs.items()}
        if args.base:
            for name, folder in macs.items():
                (work / name / "mac-shots").mkdir()
                run(folder / "probe", "shots", f"{work / name / 'mac-shots'}/", cwd=folder)
            for name, folder in webs.items():
                browser("shots", folder, work / name / "web-shots")
            for host, sides in (("mac", macs), ("web", webs)):
                if sides:
                    same_pictures(work / "base" / f"{host}-shots", work / "new" / f"{host}-shots", host)
        if not args.time:
            if macs and platform.machine() == "arm64":
                check_copies(macs["new"] / "probe")
            for which in wanted if macs else []:
                check("mac", SCENES[which], mac_counts(macs["new"], which), MAC_LIMITS[SCENES[which]])
            if webs:
                browser("count", webs["new"], work / "counts.json")
                counts = json.loads((work / "counts.json").read_text())
                for which in wanted:
                    check("web", SCENES[which], counts[SCENES[which]], WEB_LIMITS[SCENES[which]])
            return
        results = {"mac": {}, "web": {}}
        for which in wanted:
            scene = SCENES[which]
            if macs:
                results["mac"][scene] = time_mac(macs, which, args.frames, args.rounds)
                show("mac", scene, results["mac"][scene])
            if webs:
                results["web"][scene] = time_web(webs, work, which, args.frames, args.rounds)
                show("web", scene, results["web"][scene])
        if args.out:
            Path(args.out).mkdir(parents=True, exist_ok=True)
            (Path(args.out) / "render_mixed.json").write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
