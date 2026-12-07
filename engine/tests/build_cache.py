#!/usr/bin/env python3
"""Verify ./kega incremental build manifest correctness (engine/cli/src/manifest.kizu).

Checks:
1. Initial `./kega run <dir>` builds the native binary and runs it.
2. Repeated `./kega run <dir>` without changes skips `kizu build` (0 rebuilds) and preserves binary mtime.
3. Editing a `.kizu` source file triggers a rebuild and produces the updated output.
4. Explicit `./kega build <dir> native` always rebuilds even when inputs are unchanged.
5. Removing the compiled binary triggers a rebuild on the next `./kega run`.
6. Editing `kizu.toml` triggers a rebuild on the next `./kega run`.
7. `KEGA_FORCE_BUILD=1 ./kega run <dir>` forces a rebuild.
8. `./kega build <dir> web` + manifest check: explicit build always rebuilds, while `./kega test` skips
   both native and web rebuilds when inputs are unchanged and rebuilds when a source file changes.
"""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def run_kega(*args, env=None):
    merged = os.environ.copy()
    if env:
        merged.update(env)
    return subprocess.run(
        [str(ROOT / "kega"), *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        env=merged,
    )


def main():
    pkg = f"cache_probe_{os.getpid()}"
    with tempfile.TemporaryDirectory(prefix="kega-build-cache-") as tmp:
        game = Path(tmp) / pkg
        (game / "src").mkdir(parents=True)
        (game / "tests").mkdir(parents=True)
        (game / "web").mkdir(parents=True)
        (game / "kizu.toml").write_text(
            f'[package]\nname = "{pkg}"\nversion = "0.1.0"\n\n[modules]\npaths = ["src"]\n'
        )
        (game / "kega.json").write_text(
            '{\n  "title": "Cache Probe",\n  "port": 8799,\n  "luau_roots": [],\n  "tests": ["check.mjs"],\n  "targets": ["web"]\n}\n'
        )
        main_kizu = game / "src" / "main.kizu"
        main_kizu.write_text(
            'pub fn main() -> void {\n'
            '    comptime if std::target::is_native() {\n'
            '        print("v1");\n'
            '    }\n'
            '}\n'
        )
        (game / "tests" / "check.mjs").write_text(
            'import { execFileSync } from "node:child_process";\n'
            'const out = execFileSync(process.argv[2], [], { encoding: "utf8" }).trim();\n'
            'console.log("probe:" + out);\n'
        )

        exe = ROOT / "build" / pkg
        assets = ROOT / "build" / f"{pkg}-assets"
        meshes = ROOT / "build" / f"{pkg}-meshes"
        manifests = ROOT / "build" / ".manifest"
        wat = ROOT / "build" / f"{pkg}-web.wat"

        try:
            # 1. Initial run builds native binary
            r1 = run_kega("run", str(game))
            assert r1.returncode == 0, f"initial run failed: {r1.stderr}"
            assert r1.stdout.strip() == "v1", f"expected v1, got {r1.stdout!r}"
            assert "build --target native" in r1.stderr, f"expected native build on initial run: {r1.stderr}"
            assert exe.is_file(), "expected native binary to exist"
            mtime1 = exe.stat().st_mtime_ns

            # 2. Repeated run without changes must skip build completely
            time.sleep(0.02)
            r2 = run_kega("run", str(game))
            assert r2.returncode == 0, f"cached run failed: {r2.stderr}"
            assert r2.stdout.strip() == "v1", f"expected v1, got {r2.stdout!r}"
            assert "build --target native" not in r2.stderr, f"unexpected rebuild on unchanged run: {r2.stderr}"
            assert exe.stat().st_mtime_ns == mtime1, "binary mtime changed despite unchanged inputs"

            # 3. Source change must trigger rebuild and reflect new output
            main_kizu.write_text(
                'pub fn main() -> void {\n'
                '    comptime if std::target::is_native() {\n'
                '        print("v2");\n'
                '    }\n'
                '}\n'
            )
            r3 = run_kega("run", str(game))
            assert r3.returncode == 0, f"source-change run failed: {r3.stderr}"
            assert r3.stdout.strip() == "v2", f"expected v2 after source edit, got {r3.stdout!r}"
            assert "build --target native" in r3.stderr, f"expected rebuild after source edit: {r3.stderr}"
            mtime3 = exe.stat().st_mtime_ns

            # 4. Explicit `./kega build <game> native` must always rebuild
            native_manifest = manifests / f"{pkg}.native"
            m_mtime3 = native_manifest.stat().st_mtime_ns
            time.sleep(0.02)
            r4 = run_kega("build", str(game), "native")
            assert r4.returncode == 0, f"explicit build native failed: {r4.stderr}"
            assert "build --target native" in r4.stderr, f"explicit build did not invoke kizu build: {r4.stderr}"
            assert native_manifest.stat().st_mtime_ns != m_mtime3, "explicit build did not refresh manifest"

            # 5. Deleting output artifact must trigger rebuild on run
            exe.unlink()
            r5 = run_kega("run", str(game))
            assert r5.returncode == 0, f"run after delete failed: {r5.stderr}"
            assert "build --target native" in r5.stderr, f"expected rebuild after deleting output: {r5.stderr}"

            # 6. Editing kizu.toml must trigger rebuild
            (game / "kizu.toml").write_text(
                f'[package]\nname = "{pkg}"\nversion = "0.2.0"\n\n[modules]\npaths = ["src"]\n'
            )
            r6 = run_kega("run", str(game))
            assert r6.returncode == 0, f"run after toml edit failed: {r6.stderr}"
            assert "build --target native" in r6.stderr, f"expected rebuild after kizu.toml edit: {r6.stderr}"

            # 7. KEGA_FORCE_BUILD=1 must force rebuild
            r7 = run_kega("run", str(game), env={"KEGA_FORCE_BUILD": "1"})
            assert r7.returncode == 0, f"forced run failed: {r7.stderr}"
            assert "build --target native" in r7.stderr, f"expected rebuild with KEGA_FORCE_BUILD=1: {r7.stderr}"

            # 8. Web build + incremental test skip + source edit invalidation
            r8 = run_kega("build", str(game), "web")
            assert r8.returncode == 0, f"explicit build web failed: {r8.stderr}"
            assert "build --target wasm32-browser" in r8.stderr, f"explicit build web did not run: {r8.stderr}"
            wasm_path = game / "web" / "dist" / "app.wasm"
            assert wasm_path.is_file(), "expected app.wasm"
            wasm_mtime = wasm_path.stat().st_mtime_ns

            time.sleep(0.02)
            r9 = run_kega("test", str(game))
            assert r9.returncode == 0, f"cached test failed: {r9.stderr}\n{r9.stdout}"
            assert "probe:v2" in r9.stdout, f"expected probe:v2, got {r9.stdout!r}"
            assert "build --target native" not in r9.stderr, f"test rebuilt native unnecessarily: {r9.stderr}"
            assert "build --target wasm32-browser" not in r9.stderr, f"test rebuilt web unnecessarily: {r9.stderr}"
            assert wasm_path.stat().st_mtime_ns == wasm_mtime, "app.wasm changed unnecessarily"

            main_kizu.write_text(
                'pub fn main() -> void {\n'
                '    comptime if std::target::is_native() {\n'
                '        print("v3");\n'
                '    }\n'
                '}\n'
            )
            r10 = run_kega("test", str(game))
            assert r10.returncode == 0, f"test after edit failed: {r10.stderr}"
            assert "probe:v3" in r10.stdout, f"expected probe:v3, got {r10.stdout!r}"
            assert "build --target native" in r10.stderr, f"test missed native rebuild: {r10.stderr}"
            assert "build --target wasm32-browser" in r10.stderr, f"test missed web rebuild: {r10.stderr}"

            if wat.is_file():
                original = wat.read_bytes()
                wat.write_bytes(b"stale")
                repaired = run_kega("test", str(game))
                assert repaired.returncode == 0, repaired.stderr
                assert "build --target wasm32-browser" in repaired.stderr, "modified WAT did not invalidate the build"
                assert wat.read_bytes() == original, "expected WAT from the current source"

            print("build-cache: ok (native, Web and WAT manifests)")
        finally:
            exe.unlink(missing_ok=True)
            wat.unlink(missing_ok=True)
            shutil.rmtree(assets, ignore_errors=True)
            shutil.rmtree(meshes, ignore_errors=True)
            if manifests.is_dir():
                for mf in manifests.glob(f"{pkg}.*"):
                    mf.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
