import os
import shutil
import subprocess
import uuid
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


@contextmanager
def windows_probe(kizu, package, work):
    mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
    env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ.copy()
    env["KIZU_MINGW_ROOT"] = subprocess.check_output([
        "python3", ROOT / "tools/win_pe.py", "prepare", package, work / "console", "--subsystem", "console",
    ], env=env, text=True).strip()
    exe = work / "probe.exe"
    subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", exe, package], check=True, env=env)
    assets = work / "probe-assets"
    shaders = assets / "shaders"
    shaders.mkdir(parents=True)
    shutil.copy(ROOT / "engine/shaders/win_sm50.dxbc", shaders)
    pak = exe.with_suffix(".pak")
    subprocess.run(["python3", ROOT / "tools/pack.py", pak, assets, "meshes", "shaders"], check=True)
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    temp = subprocess.check_output(["ssh", host, "echo %TEMP%"], text=True).strip().replace("\\", "/")
    if not temp or temp == "%TEMP%":
        raise RuntimeError("Windows temporary directory unavailable")
    remote = f"{temp}/kega-probe-{uuid.uuid4().hex}"
    subprocess.run(["ssh", host, f'mkdir "{remote}"'], check=True)
    try:
        subprocess.run(["scp", "-q", exe, pak, f"{host}:{remote}/"], check=True)
        yield host, remote
    finally:
        subprocess.run(["ssh", host, f'rmdir /s /q "{remote}"'], check=True)


def windows_shots(kizu, package, work, names):
    win = work / "win"
    win.mkdir()
    with windows_probe(kizu, package, work) as (host, remote):
        subprocess.run(["ssh", host, f'cd /d "{remote}" && probe.exe ./'], check=True)
        for name in names:
            subprocess.run(["scp", "-q", f"{host}:{remote}/{name}", win / name], check=True)
    return win
