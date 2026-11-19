import binascii
import os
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
    subprocess.run([str(exe)], cwd=work, check=True)
    subprocess.run(["node", str(HERE / "check.mjs"), str(work / "overlay.bgra")], check=True)
    if "--web" in sys.argv:
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(work / "dist"), str(package)], check=True)
        shutil.copy(ROOT / "engine/web/overlay.js", work)
        for name in ["browser.html", "check.mjs"]:
            shutil.copy(HERE / name, work)
        chrome = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        page = subprocess.run([chrome, "--headless=new", "--allow-file-access-from-files", "--disable-gpu", "--no-first-run",
                               "--user-data-dir=" + str(work / "profile"), "--virtual-time-budget=10000", "--dump-dom", (work / "browser.html").as_uri()],
                              capture_output=True, text=True, timeout=60, check=True).stdout
        if '<pre id="result">passed</pre>' not in page:
            raise RuntimeError(page.split("<script")[0])


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        run(Path(directory).resolve())
