#!/usr/bin/env python3
"""Verify batch `shots` (pair args, @list file, --size) and optimized `clip` PNG/BGRA/I420 output."""

import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import icon  # noqa: E402


def main():
    if sys.platform != "darwin":
        print("batch-shots: Darwin only, skipped")
        return
    subprocess.run([str(ROOT / "kega"), "run", "hello", "texts"], cwd=ROOT, check=True, capture_output=True)
    exe = str(ROOT / "build" / "hello")
    log = "UUUURRDRRDURDRDRDRUULUUUDUDDDUUULDDRULLLURDDULRRRUUURRDLDLRLUDRDD"
    ticks = [0, 3, 6, 9, 12]

    with tempfile.TemporaryDirectory(prefix="kega-batch-shots-") as td:
        d = Path(td)
        # 1. Single shot references
        for i, tk in enumerate(ticks):
            subprocess.run([exe, "shot", str(d / f"ref_{i}.png"), log, str(tk)], check=True, capture_output=True)

        # 2. Pair-arg batch shots
        pair_cmd = [exe, "shots", log]
        for i, tk in enumerate(ticks):
            pair_cmd += [str(d / f"pair_{i}.png"), str(tk)]
        subprocess.run(pair_cmd, check=True, capture_output=True)

        # 3. @list batch shots (with different logs per line)
        list_file = d / "jobs.txt"
        list_file.write_text("".join(f"{d / f'list_{i}.png'}\t{log}\t{tk}\n" for i, tk in enumerate(ticks)), encoding="utf-8")
        subprocess.run([exe, "shots", f"@{list_file}"], check=True, capture_output=True)

        for i in range(len(ticks)):
            rw, rh, rp = icon.decode_png((d / f"ref_{i}.png").read_bytes())
            pw, ph, pp = icon.decode_png((d / f"pair_{i}.png").read_bytes())
            lw, lh, lp = icon.decode_png((d / f"list_{i}.png").read_bytes())
            assert (rw, rh) == (1280, 720), f"bad size {(rw, rh)}"
            assert (pw, ph) == (rw, rh) and pp == rp, f"pair frame {i} differed from shot"
            assert (lw, lh) == (rw, rh) and lp == rp, f"list frame {i} differed from shot"

        # 4. Custom --size
        subprocess.run([exe, "shots", "--size", "640x360", log, str(d / "small.png"), "5"], check=True, capture_output=True)
        sw, sh, _ = icon.decode_png((d / "small.png").read_bytes())
        assert (sw, sh) == (640, 360), f"expected 640x360, got {(sw, sh)}"

        # 5. clip PNG + BGRA + I420
        subprocess.run([exe, "clip", str(d / "c_"), log, "0,3,1,320,180"], check=True, capture_output=True)
        for n in range(4):
            cw, ch, _ = icon.decode_png((d / f"c_{100000 + n}.png").read_bytes())
            assert (cw, ch) == (320, 180)
        bgra = d / "c.bgra"
        i420 = d / "c.i420"
        subprocess.run([exe, "clip", str(bgra), log, "0,3,1,320,180"], check=True, capture_output=True)
        subprocess.run([exe, "clip", str(i420), log, "0,3,1,320,180"], check=True, capture_output=True)
        assert bgra.stat().st_size == 4 * 320 * 180 * 4
        assert i420.stat().st_size == 4 * 320 * 180 * 3 // 2

    print("batch-shots: ok")


if __name__ == "__main__":
    main()
