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


def orange_mask(pixels):
    return {i for i in range(0, len(pixels), 4) if pixels[i + 2] > pixels[i] + 35 and pixels[i + 2] > 110}


def cyan_mask(pixels):
    return {i for i in range(0, len(pixels), 4) if pixels[i] > pixels[i + 2] + 20 and pixels[i + 1] > pixels[i + 2] + 15}


def check_images(folder, label):
    shapes = (folder / "shapes.raw").read_bytes()
    meshes = (folder / "meshes.raw").read_bytes()
    assert len(shapes) == len(meshes) == 640 * 360 * 4
    so = orange_mask(shapes)
    sc = cyan_mask(shapes)
    mo = orange_mask(meshes)
    print(f"{label}: shapes orange={len(so)} cyan={len(sc)}, meshes orange={len(mo)}")
    assert len(so) > 5000, (label, "shapes past 4096 missing", len(so))
    assert len(sc) > 500, (label, "translucent shapes past 4096 missing", len(sc))
    assert len(mo) > 5000, (label, "meshes past 4096 missing", len(mo))
    return shapes, meshes


def compare_hosts(native_pair, other_pair, label):
    for kind, a, b in (("shapes", native_pair[0], other_pair[0]), ("meshes", native_pair[1], other_pair[1])):
        ma = orange_mask(a)
        mb = orange_mask(b)
        overlap = len(ma & mb) / len(ma | mb)
        print(f"native/{label} {kind} silhouettes: {overlap:.1%} overlap")
        assert overlap > 0.88, (label, kind, overlap)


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
    exe = work / "scene-growth.exe"
    run(KIZU, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", exe, package, env=env)
    reserve_probe_stack(exe)
    folder = work / "windows"
    folder.mkdir()
    remote = f"kega-scene-growth-{uuid.uuid4().hex}"
    run("ssh", host, f"mkdir {remote}")
    try:
        run("scp", "-q", exe, f"{host}:{remote}/shot.exe")
        done = run("ssh", host, f"{remote}\\shot.exe {remote}/", capture_output=True, text=True)
        assert [n for n in done.stdout.splitlines() if n.lstrip("-").isdigit()] == fingerprints, done.stdout
        for name in ("shapes.raw", "meshes.raw"):
            run("scp", "-q", f"{host}:{remote}/{name}", folder)
    finally:
        run("ssh", host, f"rmdir /s /q {remote}")
    return check_images(folder, "windows")


def main():
    with tempfile.TemporaryDirectory(prefix="kega-scene-growth-") as temp:
        work = Path(temp)
        package = work / "pkg"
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
        native_pair = check_images(native, "native")

        if shutil.which("luau"):
            ir = work / "probe.ir"
            with ir.open("wb") as sink:
                run(KIZU, "ir", package, stdout=sink)
            roots = ["new_scene", "clear_scene", "add_shape", "add_mesh", "scene_page", "release_scene"]
            args = [part for name in roots for part in ("--root", f"probe::engine::{name}")]
            run(sys.executable, ROOT / "tools/luau/kizu2luau.py", ir, "-o", work / "probe.luau", *args)
            shutil.copy(ROOT / "engine/roblox/src/Pool.luau", work)
            shutil.copy(HERE / "luau_check.luau", work)
            run("luau", "-O2", "luau_check.luau", cwd=work)

        if "--windows" in sys.argv:
            compare_hosts(native_pair, shoot_windows(work, package, fingerprints), "Windows")
        if "--no-web" in sys.argv:
            return
        web = work / "web"
        run(KIZU, "build", "--target", "wasm32-browser", "--emit", "esm", "--opt", "-o", web / "dist", package)
        shutil.copy(HERE / "browser.html", web)
        for js_file in (ROOT / "engine/web").glob("*.js"):
            shutil.copy(js_file, web)
        shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
        shots = work / "chrome"
        shots.mkdir()
        run("node", HERE / "browser.cjs", web, shots, *fingerprints)
        web_pair = check_images(shots, "chrome")
        compare_hosts(native_pair, web_pair, "Web")


if __name__ == "__main__":
    main()
