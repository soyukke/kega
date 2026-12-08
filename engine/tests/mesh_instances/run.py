import os
import shutil
import struct
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
KIZU = os.environ.get("KIZU", "kizu")


def run(*args, **kwargs):
    try:
        return subprocess.run(args, check=True, **kwargs)
    except subprocess.CalledProcessError as error:
        if error.stdout:
            print(error.stdout)
        if error.stderr:
            print(error.stderr, file=sys.stderr)
        raise


def compare(folder, tolerance):
    batched = (folder / "batched.raw").read_bytes()
    singles = (folder / "singles.raw").read_bytes()
    assert len(batched) == len(singles) == 640 * 360 * 4
    assert sum(batched[i + 2] > batched[i] + 30 for i in range(0, len(batched), 4)) > 1000
    mismatches = sum(abs(a - b) > tolerance for a, b in zip(batched, singles))
    assert mismatches < 25, (folder.name, mismatches)
    max_diff = max(abs(a - b) for a, b in zip(batched, singles))
    print(f"{folder.name}: {mismatches} channels differ by more than {tolerance}, max delta {max_diff}")
    return batched



def compare_hosts(native, other, label):
    masks = [
        {i for i in range(0, len(pixels), 4) if pixels[i + 2] > pixels[i] + 30}
        for pixels in (native, other)
    ]
    overlap = len(masks[0] & masks[1]) / len(masks[0] | masks[1])
    print(f"native/{label} mesh silhouettes: {overlap:.1%} overlap")
    assert overlap > 0.90, overlap



def reserve_probe_stack(exe):
    data = bytearray(exe.read_bytes())
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    optional = pe + 24
    assert data[pe:pe + 4] == b"PE\0\0" and struct.unpack_from("<H", data, optional)[0] == 0x20B
    stack_reserve = optional + 72
    prior_bytes = struct.unpack_from("<Q", data, stack_reserve)[0]
    struct.pack_into("<Q", data, stack_reserve, max(prior_bytes, 32 * 1024 * 1024))
    exe.write_bytes(data)

def shoot_windows(work, package, fingerprints):
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    mingw = os.environ.get("LLVM_MINGW")
    env = os.environ.copy()
    if mingw:
        env["PATH"] = str(Path(mingw) / "bin") + os.pathsep + env["PATH"]
    exe = work / "mesh-instances.exe"
    run(KIZU, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", exe, package, env=env)
    reserve_probe_stack(exe)
    folder = work / "windows"
    folder.mkdir()
    remote = f"kega-mesh-instances-{uuid.uuid4().hex}"
    run("ssh", host, f"mkdir {remote}")
    try:
        run("scp", "-q", exe, f"{host}:{remote}/shot.exe")
        done = run("ssh", host, f"{remote}\\shot.exe {remote}/", capture_output=True, text=True)
        assert [n for n in done.stdout.splitlines() if n.lstrip("-").isdigit()] == fingerprints, done.stdout
        for name in ("batched.raw", "singles.raw"):
            run("scp", "-q", f"{host}:{remote}/{name}", folder)
    finally:
        run("ssh", host, f"rmdir /s /q {remote}")
    return compare(folder, 0)

def check_host_warnings():
    for name in ("mac_host.kizu", "win_host.kizu"):
        text = (ROOT / "engine/kizu/engine" / name).read_text(encoding="utf-8")
        assert "warn_scene_lost(" in text, f"{name} must call warn_scene_lost"
        assert "add_mesh: 上限" not in text and "add_burst: 上限" not in text, f"{name} must not hardcode scene lost warnings"


def main():
    check_host_warnings()
    with tempfile.TemporaryDirectory(prefix="kega-mesh-instances-") as temp:
        work = Path(temp)
        package = work / "probe"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        exe = work / ("probe.exe" if os.name == "nt" else "shot")
        run(KIZU, "build", "--target", "native", "--opt", "-o", exe, package)
        if os.name == "nt":
            reserve_probe_stack(exe)
        native = work / "native"
        native.mkdir()
        fingerprints = run(exe, str(native) + os.sep, capture_output=True, text=True).stdout.splitlines()
        assert len(fingerprints) == 2 and all(n.lstrip("-").isdigit() for n in fingerprints), fingerprints
        native_pixels = compare(native, 0)
        if "--windows" in sys.argv:
            compare_hosts(native_pixels, shoot_windows(work, package, fingerprints), "Windows")
        if "--no-web" in sys.argv:
            return
        web = work / "web"
        run(KIZU, "build", "--target", "wasm32-browser", "--emit", "esm", "--opt", "-o", web / "dist", package)
        shutil.copy(HERE / "browser.html", web)
        shutil.copy(ROOT / "engine/web/look.js", web)
        shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
        shots = work / "chrome"
        shots.mkdir()
        run("node", HERE / "browser.cjs", web, shots, *fingerprints)
        web_pixels = compare(shots, 2)
        compare_hosts(native_pixels, web_pixels, "Web")


if __name__ == "__main__":
    main()
