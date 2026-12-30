import binascii
import json
import math
import os
import wave
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def checker():
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", binascii.crc32(kind + data))
    rows = b"".join(b"\0" + b"".join(bytes((40 + (x // 16) * 45, 30 + (y // 16) * 70, 80)) for x in range(64)) for y in range(48))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">2I5B", 64, 48, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def run(work):
    package = work / "package"
    src = package / "src"
    shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
    shutil.copy(HERE / "bitmap.kizu", src / "engine")
    shutil.copy(HERE / "main.kizu", src)
    (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    for path in [work / "probe-assets/images", work / "images"]:
        path.mkdir(parents=True)
        (path / "checker.png").write_bytes(checker())
    kizu = os.environ.get("KIZU", "kizu")
    exe = work / ("probe.exe" if os.name == "nt" else "probe")
    subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
    (package / "verify.json").write_text(json.dumps({"budgets":{"overlay_items":{"runs":[[]], "match":"^([0-9]+)$", "limit":12328}}}))
    budget = subprocess.run([sys.executable, str(ROOT / "tools/verify.py"), "budgets", package.as_posix(), str(exe)], cwd=work,
                            capture_output=True, encoding="utf-8", env={**os.environ, "PYTHONIOENCODING":"utf-8"}, check=True).stdout
    if "12328 / 12328" not in budget:
        raise RuntimeError(budget)
    print("Overlay budget verified at 12328 / 12328")
    subprocess.run(["node", str(HERE / "check.mjs"), str(work / "overlay.bgra")], check=True)
    if "--window-modes" in sys.argv:
        shutil.copy(HERE / "window.kizu", src / "engine")
        main = src / "main.kizu"
        scene = main.read_text()
        main.write_text(scene[:scene.index("pub fn main()")] + """pub fn main() -> std::process::Error!std::process::ExitStatus {
    if engine::test_window_modes() {
        return std::process::ExitStatus::Success;
    }
    return std::process::ExitStatus::Failure;
}
""")
        window = work / ("window.exe" if os.name == "nt" else "window")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(window), str(package)], check=True)
        subprocess.run([str(window)], cwd=work, timeout=45, check=True)
        main.write_text(scene)
        (src / "engine/window.kizu").unlink()
    if "--web" in sys.argv:
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(work / "dist"), str(package)], check=True)
        shutil.copy(ROOT / "engine/web/overlay.js", work)
        shutil.copy(ROOT / "engine/web/panorama.js", work)
        shutil.copy(ROOT / "engine/web/photo.js", work)
        shutil.copy(ROOT / "engine/web/font-widths.js", work)
        shutil.copy(ROOT / "engine/web/text-lines.js", work)
        shutil.copy(ROOT / "engine/web/audio.js", work)
        sounds = {}
        for name, hz in [("a", 220), ("b", 880)]:
            dest = name + ".wav"
            with wave.open(str(work / dest), "wb") as wav:
                wav.setparams((1, 2, 16000, 0, "NONE", ""))
                wav.writeframes(b"".join(struct.pack("<h", round(5000 * math.sin(2 * math.pi * hz * i / 16000))) for i in range(16000)))
            sounds["bgm_" + name] = {"file": dest}
        (work / "manifest.json").write_text(json.dumps({"sounds":sounds, "bar":2}))
        for name in ["browser.html", "check.mjs"]:
            shutil.copy(HERE / name, work)
        subprocess.run(["node", str(HERE / "browser.cjs"), (work / "browser.html").as_uri()], timeout=90, check=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        run(Path(directory).resolve())
