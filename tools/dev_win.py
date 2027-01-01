#!/usr/bin/env python3
"""Windows ネイティブ実機向け開発ランナー (./kega dev <ゲーム> --win <ssh-host>)."""

import argparse
import base64
import hashlib
import io
import os
import queue
import re
import signal
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
from pathlib import Path

from dev import DevState, load_scenes_doc, safe_dev_path, walk_snapshot
from games import game_dir, given, named

ROOT = Path(__file__).resolve().parent.parent


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def count_play_frames(text):
    total = 0
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        cmd = parts[0]
        if cmd == "frames" and len(parts) >= 2:
            try:
                n = int(parts[1])
                if n > 0:
                    total += n
            except ValueError:
                pass
        elif cmd == "dt" and len(parts) >= 2:
            try:
                m = int(parts[1])
                if m >= 0:
                    total += 1
            except ValueError:
                pass
    return total


def ps_quote(value):
    return "'" + str(value).replace("'", "''") + "'"


def cmd_escape_value(value):
    cleaned = str(value).replace("\r", "").replace("\n", "").replace('"', "")
    return cleaned.replace("%", "%%")


def build_run_cmd(exe_name, env_map):
    lines = ["@echo off", "chcp 65001 >nul", 'cd /d "%~dp0"']
    for key in sorted(env_map.keys()):
        val = env_map[key]
        if val is None or val == "":
            continue
        lines.append(f'set "{key}={cmd_escape_value(val)}"')
    lines.append(f'start "" "%~dp0{exe_name}"')
    return "\r\n".join(lines) + "\r\n"


def build_next_env(env_map):
    return "".join(f"{key}={str(val).replace(chr(13), '').replace(chr(10), '')}\n" for key, val in sorted(env_map.items()) if val)


def resolve_scene_choice(scenes, selector):
    if selector is None or str(selector).strip() == "":
        return None
    token = str(selector).strip()
    for s in scenes:
        if s.get("id") == token:
            return s
    if token.isdigit():
        idx = int(token)
        if 1 <= idx <= len(scenes):
            return scenes[idx - 1]
    return None


MAX_SCENES = 64
SWITCH_HINT = "[kega dev win] 起動中の exe が場面の切り替えを受け取らなかったため再起動する。desktop.kizu の run_win を while engine::win_next_run(var win) で回すとウィンドウを閉じずに切り替えられる (見本: games/hello/src/desktop/desktop.kizu)"


def encode_scenes_env(scenes, max_scenes=MAX_SCENES):
    if not scenes:
        return ""
    parts = []
    for item in scenes:
        if len(parts) >= max_scenes:
            break
        if not isinstance(item, dict):
            continue
        sid = str(item.get("id") or "").replace("|", "").replace("=", "").replace("\r", "").replace("\n", "").replace('"', "").strip()
        if not sid:
            continue
        raw_name = str(item.get("name") or sid)
        label = raw_name.replace("|", " ").replace("=", "-").replace("\r", "").replace("\n", "").replace('"', "").strip()
        if not label:
            label = sid
        if len(label) > 24:
            label = label[:24]
        parts.append(f"{sid}={label}")
    return "|".join(parts)


def encode_scene_meta_env(scenes, max_scenes=MAX_SCENES):
    if not scenes:
        return ""
    parts = []
    for item in scenes:
        if len(parts) >= max_scenes:
            break
        if not isinstance(item, dict):
            continue
        sid = str(item.get("id") or "").replace("|", "").replace("=", "").replace("\r", "").replace("\n", "").replace('"', "").strip()
        if not sid:
            continue
        at_str = str(item["at"]) if isinstance(item.get("at"), int) and item["at"] >= 0 else ""
        src = "bookmark" if str(item.get("source") or "") == "bookmark" else "preset"
        raw_note = str(item.get("note") or "")
        note = raw_note.replace("|", " ").replace(";", ",").replace("\r", "").replace("\n", " ").replace('"', "").strip()
        if len(note) > 64:
            note = note[:64]
        parts.append(f"{at_str};{src};{note}")
    return "|".join(parts)


def parse_control_signal(text):
    if text is None:
        return None
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = normalized.split("\n")
    header = lines[0].strip() if lines else ""
    if not header:
        return None
    tokens = header.split()
    cmd = tokens[0].lower()
    if cmd == "restart":
        return {"kind": "restart"}
    if cmd == "blank":
        return {"kind": "blank"}
    if cmd == "scene" and len(tokens) >= 2:
        return {"kind": "scene", "scene_id": tokens[1]}
    if cmd == "seek" and len(tokens) >= 2:
        try:
            target = int(tokens[1])
        except ValueError:
            return None
        if target < 0:
            return None
        paused = True
        if len(tokens) >= 3:
            try:
                paused = int(tokens[2]) != 0
            except ValueError:
                paused = True
        body_lines = lines[1:]
        if body_lines and body_lines[0].strip() == "---":
            body_lines = body_lines[1:]
        recording = "\n".join(body_lines)
        return {"kind": "seek", "at": target, "paused": paused, "recording": recording}
    return None


def resolve_launch_env(
    *,
    remote_dir,
    dev_dir,
    scene=None,
    scenes=None,
    play_rel=None,
    seek_play_remote=None,
    at_override=None,
    paused=False,
    lang_override=None,
    force_warp=False,
    auto_exit=False,
):
    env = {
        "KEGA_DEV": "1",
        "KEGA_DEV_BOOKMARK_OUT": f"{remote_dir}\\bookmark.play",
        "KEGA_DEV_RESTART_OUT": f"{remote_dir}\\restart.flag",
        "KEGA_DEV_SEEK_OUT": f"{remote_dir}\\seek.flag",
        "KEGA_DEV_NEXT": f"{remote_dir}\\next.env",
    }
    rec = play_rel
    at_val = None
    lang_val = None
    step_micros = None
    scene_label = ""

    if scene is not None:
        scene_label = str(scene.get("id") or scene.get("name") or "")
        if not rec and scene.get("recording"):
            rec = str(scene["recording"])
        if isinstance(scene.get("at"), int) and scene["at"] >= 0:
            at_val = scene["at"]
        if isinstance(scene.get("lang"), str) and scene["lang"]:
            lang_val = scene["lang"]
        if isinstance(scene.get("step_micros"), int) and scene["step_micros"] > 0:
            step_micros = scene["step_micros"]

    if at_override is not None:
        at_val = at_override
    if lang_override:
        lang_val = lang_override

    if seek_play_remote:
        env["KEGA_DEV_PLAY"] = str(seek_play_remote)
    elif rec:
        rel_posix = rec.replace("\\", "/").lstrip("/")
        if not safe_dev_path(dev_dir, rel_posix):
            raise ValueError(f"recording path escapes dev/: {rec}")
        rel_win = rel_posix.replace("/", "\\")
        env["KEGA_DEV_PLAY"] = f"{remote_dir}\\dev\\{rel_win}"
    if at_val is not None:
        env["KEGA_DEV_AT"] = str(at_val)
    if paused:
        env["KEGA_DEV_PAUSED"] = "1"
    if lang_val:
        env["KEGA_DEV_LANG"] = lang_val
        env["KEGA_LANG"] = lang_val
    if step_micros:
        env["KEGA_DEV_STEP_MICROS"] = str(step_micros)
    if scene_label:
        env["KEGA_DEV_SCENE"] = scene_label
    encoded_scenes = encode_scenes_env(scenes)
    if encoded_scenes:
        env["KEGA_DEV_SCENES"] = encoded_scenes
    encoded_meta = encode_scene_meta_env(scenes)
    if encoded_meta:
        env["KEGA_DEV_SCENE_META"] = encoded_meta
    if force_warp:
        env["KEGA_FORCE_WARP"] = "1"
    if auto_exit:
        env["KEGA_DEV_AUTO_EXIT"] = "1"
    return env


def take_win_watch_snapshots(gdir):
    build_snap = {}
    build_snap.update(walk_snapshot(gdir / "src", suffixes=(".kizu",)))
    build_snap.update(walk_snapshot(gdir / "kizu.toml"))
    build_snap.update(walk_snapshot(gdir / "kega.json"))
    build_snap.update(walk_snapshot(gdir / "shaders"))
    build_snap.update(walk_snapshot(ROOT / "engine" / "kizu", suffixes=(".kizu",)))
    build_snap.update(walk_snapshot(ROOT / "engine" / "shaders"))
    for sub in ("audio", "fonts", "images", "texts", "models", "licenses"):
        build_snap.update(walk_snapshot(gdir / "web" / sub))
    dev_snap = walk_snapshot(gdir / "dev")
    return build_snap, dev_snap


def make_dev_tar_bytes(dev_dir):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tf:
        if dev_dir.is_dir():
            for dirpath, dirnames, filenames in os.walk(dev_dir):
                dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
                for fname in sorted(filenames):
                    if fname.startswith("."):
                        continue
                    full = Path(dirpath) / fname
                    rel = full.relative_to(dev_dir).as_posix()
                    tf.add(full, arcname=rel)
    return buf.getvalue()


class SshTransport:
    def __init__(self, host):
        self.host = host
        self._tmpdir = tempfile.TemporaryDirectory(prefix="kega-dev-win-")
        self._sock = str(Path(self._tmpdir.name) / "ctrl.sock")
        self._mux_ok = True

    def _base_opts(self):
        opts = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"]
        if self._mux_ok:
            opts.extend(["-o", "ControlMaster=auto", "-o", f"ControlPath={self._sock}", "-o", "ControlPersist=120"])
        return opts

    def run_ps(self, script, *, stdin_bytes=None, check=True):
        encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
        cmd = ["ssh", *self._base_opts(), self.host, "powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded]
        res = subprocess.run(cmd, input=stdin_bytes, capture_output=True)
        if res.returncode != 0 and self._mux_ok and b"ControlPath" in (res.stderr or b""):
            self._mux_ok = False
            cmd = ["ssh", *self._base_opts(), self.host, "powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded]
            res = subprocess.run(cmd, input=stdin_bytes, capture_output=True)
        if check and res.returncode != 0:
            err = (res.stderr or res.stdout or b"").decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"ssh {self.host} failed ({res.returncode}): {err}")
        return res

    def run_cmd(self, remote_args, *, stdin_bytes=None, check=True):
        cmd = ["ssh", *self._base_opts(), self.host, *remote_args]
        res = subprocess.run(cmd, input=stdin_bytes, capture_output=True)
        if check and res.returncode != 0:
            err = (res.stderr or res.stdout or b"").decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"ssh {self.host} failed ({res.returncode}): {err}")
        return res

    def scp_to(self, local_path, remote_win_path):
        target = remote_win_path.replace("\\", "/")
        cmd = ["scp", "-q", *self._base_opts(), str(local_path), f"{self.host}:{target}"]
        res = subprocess.run(cmd, capture_output=True)
        if res.returncode != 0:
            err = (res.stderr or res.stdout or b"").decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"scp to {self.host}:{target} failed: {err}")

    def close(self):
        if self._mux_ok and os.path.exists(self._sock):
            subprocess.run(["ssh", "-o", f"ControlPath={self._sock}", "-O", "exit", self.host], capture_output=True)
        self._tmpdir.cleanup()


class WinDevRunner:
    def __init__(
        self,
        *,
        game_name,
        game_arg,
        gdir,
        host,
        transport=None,
        scene_selector=None,
        play_rel=None,
        at_override=None,
        paused=False,
        lang_override=None,
        force_warp=False,
        auto_exit=False,
        build_fn=None,
    ):
        self.game_name = game_name
        self.game_arg = game_arg
        self.game_dir = gdir
        self.dev_dir = gdir / "dev"
        self.host = host
        self.transport = transport or SshTransport(host)
        self.scene_selector = scene_selector
        self.play_rel = play_rel
        self.at_override = at_override
        self.paused = paused
        self.lang_override = lang_override
        self.force_warp = force_warp
        self.auto_exit = auto_exit
        self.build_fn = build_fn or self._default_build
        self.dev_state = DevState(game_name, game_arg, gdir)
        self.remote_dir = ""
        self.task_name = f"kega-dev-{re.sub(r'[^a-zA-Z0-9_-]', '-', game_name)}"
        self.exe_name = f"{game_name}.exe"
        self.pak_name = f"{game_name}.pak"
        self.win_out_dir = ROOT / "build" / f"{game_name}-win"
        self.pending_seek = None
        self.last_signal = None

    def _default_build(self):
        t0 = time.monotonic()
        cmd = [str(ROOT / "kega"), "_verify-build", self.game_arg, "win-fast"]
        done = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True)
        elapsed = time.monotonic() - t0
        if done.returncode != 0:
            msg = (done.stderr or done.stdout or f"win build failed ({done.returncode})").strip()
            print(f"[kega dev win] build failed ({elapsed:.2f}s):\n{msg}", file=sys.stderr, flush=True)
            return False
        print(f"[kega dev win] built {self.exe_name} ({elapsed:.2f}s)", flush=True)
        return True

    def ensure_remote_dir(self):
        if self.remote_dir:
            return self.remote_dir
        res = self.transport.run_ps("[Console]::Out.Write((Get-Item -LiteralPath $env:TEMP).FullName)")
        remote_temp = res.stdout.decode("utf-8", errors="replace").strip().rstrip("\\")
        if not remote_temp:
            raise RuntimeError(f"{self.host} の %TEMP% を取得できなかった")
        self.remote_dir = f"{remote_temp}\\kega-dev\\{self.game_name}"
        self.transport.run_ps(
            f"New-Item -ItemType Directory -Force -Path {ps_quote(self.remote_dir)}, {ps_quote(self.remote_dir + '\\dev')} | Out-Null"
        )
        return self.remote_dir

    def stop_remote_exe(self):
        if not self.remote_dir:
            return
        remote_exe = f"{self.remote_dir}\\{self.exe_name}"
        script = (
            f"$name = {ps_quote(self.exe_name)}; "
            f"$exe = {ps_quote(remote_exe)}; "
            "$procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | "
            "Where-Object { $_.Name -eq $name -and ($_.ExecutablePath -eq $exe -or -not $_.ExecutablePath) }); "
            "foreach ($p in $procs) { "
            "Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue; "
            "Wait-Process -Id $p.ProcessId -Timeout 5 -ErrorAction SilentlyContinue }; "
            "for ($i = 0; $i -lt 20; $i++) { "
            "if (-not (Test-Path -LiteralPath $exe)) { break }; "
            "try { $fs = [IO.File]::Open($exe, [IO.FileMode]::Open, [IO.FileAccess]::Write, [IO.FileShare]::None); $fs.Close(); break } "
            "catch { Start-Sleep -Milliseconds 100 } }"
        )
        self.transport.run_ps(script, check=False)

    def sync_dev_dir(self):
        self.ensure_remote_dir()
        if not self.dev_dir.is_dir():
            return
        tar_bytes = make_dev_tar_bytes(self.dev_dir)
        dev_remote = f"{self.remote_dir}\\dev"
        tar_remote = f"{self.remote_dir}\\dev.tar"
        with tempfile.NamedTemporaryFile(prefix="kega-dev-tar-", suffix=".tar", delete=False) as tf:
            tf.write(tar_bytes)
            local_tar = Path(tf.name)
        try:
            self.transport.scp_to(local_tar, tar_remote)
        finally:
            try:
                local_tar.unlink()
            except OSError:
                pass
        self.transport.run_ps(
            f"if (Test-Path -LiteralPath {ps_quote(dev_remote)}) {{ Remove-Item -Recurse -Force -LiteralPath {ps_quote(dev_remote)} }}; "
            f"New-Item -ItemType Directory -Force -Path {ps_quote(dev_remote)} | Out-Null; "
            f"& tar -xf {ps_quote(tar_remote)} -C {ps_quote(dev_remote)}; "
            f"$rc = $LASTEXITCODE; "
            f"Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath {ps_quote(tar_remote)}; "
            "if ($rc -ne 0) { exit $rc }"
        )

    def sync_binaries(self):
        self.ensure_remote_dir()
        local_exe = self.win_out_dir / self.exe_name
        local_pak = self.win_out_dir / self.pak_name
        if not local_exe.is_file():
            raise RuntimeError(f"built exe not found: {local_exe}")

        self.stop_remote_exe()
        self.transport.scp_to(local_exe, f"{self.remote_dir}\\{self.exe_name}")

        if local_pak.is_file():
            local_hash = sha256_file(local_pak)
            hash_file = f"{self.remote_dir}\\{self.pak_name}.sha256"
            pak_file = f"{self.remote_dir}\\{self.pak_name}"
            res = self.transport.run_ps(
                f"if ((Test-Path {ps_quote(pak_file)}) -and (Test-Path {ps_quote(hash_file)})) "
                f"{{ [Console]::Out.Write((Get-Content -Raw {ps_quote(hash_file)}).Trim()) }}",
                check=False,
            )
            remote_hash = res.stdout.decode("utf-8", errors="replace").strip()
            if remote_hash != local_hash:
                self.transport.scp_to(local_pak, pak_file)
                self.transport.run_ps(f"[IO.File]::WriteAllText({ps_quote(hash_file)}, {ps_quote(local_hash)})")
                print(f"[kega dev win] synced {self.pak_name}", flush=True)
            else:
                print(f"[kega dev win] {self.pak_name} unchanged (skipped upload)", flush=True)

    def current_scene(self):
        doc = load_scenes_doc(self.dev_dir)
        scenes = doc.get("scenes", [])
        return resolve_scene_choice(scenes, self.scene_selector), scenes

    def send_text(self, text, remote_win_path):
        with tempfile.TemporaryDirectory(prefix="kega-dev-send-") as tmp:
            local = Path(tmp) / remote_win_path.rsplit("\\", 1)[-1]
            local.write_bytes(text.encode("utf-8"))
            self.transport.scp_to(local, remote_win_path)

    def prepare_run(self):
        self.ensure_remote_dir()
        scene, scenes = self.current_scene()
        seek_play_remote = None
        at_override = self.at_override
        paused = self.paused
        if self.pending_seek is not None:
            seek_at, seek_paused, seek_recording = self.pending_seek
            seek_play_remote = f"{self.remote_dir}\\seek.play"
            self.send_text(seek_recording, seek_play_remote)
            at_override = seek_at
            paused = seek_paused
        env = resolve_launch_env(
            remote_dir=self.remote_dir,
            dev_dir=self.dev_dir,
            scene=scene,
            scenes=scenes,
            play_rel=self.play_rel,
            seek_play_remote=seek_play_remote,
            at_override=at_override,
            paused=paused,
            lang_override=self.lang_override,
            force_warp=self.force_warp,
            auto_exit=self.auto_exit,
        )
        label = scene["id"] if scene else (self.play_rel or "fresh")
        at_desc = env.get("KEGA_DEV_AT", "end" if "KEGA_DEV_PLAY" in env else "0")
        return env, f"scene={label} at={at_desc} {'PAUSED' if paused else 'LIVE'}"

    def switch(self):
        env, described = self.prepare_run()
        next_path = f"{self.remote_dir}\\next.env"
        sent_path = f"{self.remote_dir}\\next.tmp"
        self.send_text(build_next_env(env), sent_path)
        script = (
            f"$exe = {ps_quote(f'{self.remote_dir}\\{self.exe_name}')}; $next = {ps_quote(next_path)}; "
            f"Move-Item -Force -LiteralPath {ps_quote(sent_path)} -Destination $next; "
            "$until = (Get-Date).AddSeconds(6); "
            f"while ((Test-Path -LiteralPath $next) -and (Get-Date) -lt $until -and @(Get-Process -Name {ps_quote(self.game_name)} -ErrorAction SilentlyContinue | Where-Object {{ $_.Path -eq $exe }}).Count) "
            "{ Start-Sleep -Milliseconds 50 }; "
            "if (Test-Path -LiteralPath $next) { Remove-Item -Force -LiteralPath $next; if ((Get-Date) -ge $until) { [Console]::Out.Write('IGNORED') } } else { [Console]::Out.Write('SWITCHED') }"
        )
        res = self.transport.run_ps(script, check=False)
        if b"SWITCHED" not in res.stdout:
            if b"IGNORED" in res.stdout:
                print(SWITCH_HINT, flush=True)
            self.launch()
            return
        print(f"[kega dev win] switched {self.exe_name} on {self.host} ({described})", flush=True)

    def launch(self, *, direct=False):
        env, described = self.prepare_run()
        self.stop_remote_exe()
        rm_script = (
            f"Remove-Item -Force -ErrorAction SilentlyContinue "
            f"{ps_quote(self.remote_dir + '\\bookmark.play')}, "
            f"{ps_quote(self.remote_dir + '\\restart.flag')}, "
            f"{ps_quote(self.remote_dir + '\\seek.flag')}, "
            f"{ps_quote(self.remote_dir + '\\next.env')}"
        )
        self.transport.run_ps(rm_script, check=False)

        run_cmd_path = f"{self.remote_dir}\\run.cmd"
        self.send_text(build_run_cmd(self.exe_name, env), run_cmd_path)

        launch_ps = (
            f"$runCmd = {ps_quote(run_cmd_path)}; "
            f"$task = {ps_quote(self.task_name)}; "
            f"$a = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c \"' + $runCmd + '\"') -WorkingDirectory {ps_quote(self.remote_dir)}; "
            "$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries; "
            "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive; "
            "Register-ScheduledTask -TaskName $task -Action $a -Settings $s -Principal $p -Force | Out-Null; "
            "Start-ScheduledTask -TaskName $task; "
            "Start-Sleep -Milliseconds 350; "
            "Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue"
        )
        self.transport.run_ps(launch_ps)
        if direct:
            remote_exe = f"{self.remote_dir}\\{self.exe_name}"
            bm_path = f"{self.remote_dir}\\bookmark.play"
            wait_ps = (
                f"$name = {ps_quote(self.exe_name)}; "
                f"$exe = {ps_quote(remote_exe)}; "
                f"$bm = {ps_quote(bm_path)}; "
                "$seen = $false; "
                "$startLimit = (Get-Date).AddSeconds(5); "
                "$deadline = (Get-Date).AddSeconds(25); "
                "while ((Get-Date) -lt $deadline) { "
                "$p = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $name -and $_.ExecutablePath -eq $exe }; "
                "if ($p) { $seen = $true } "
                "elseif ($seen -or (Test-Path -LiteralPath $bm) -or (Get-Date) -ge $startLimit) { break }; "
                "Start-Sleep -Milliseconds 150 }"
            )
            self.transport.run_ps(wait_ps, check=False)

        print(f"[kega dev win] launched {self.exe_name} on {self.host} ({described})", flush=True)

    def _apply_control_signal(self, raw_text):
        sig = parse_control_signal(raw_text)
        if sig is None:
            return False
        kind = sig["kind"]
        if kind == "restart":
            self.pending_seek = None
            self.last_signal = "restart"
            return True
        if kind == "blank":
            self.scene_selector = None
            self.play_rel = None
            self.at_override = None
            self.pending_seek = None
            self.last_signal = "blank"
            return True
        if kind == "scene":
            self.scene_selector = sig["scene_id"]
            self.play_rel = None
            self.at_override = None
            self.pending_seek = None
            self.last_signal = f"scene {sig['scene_id']}"
            return True
        if kind == "seek":
            self.pending_seek = (sig["at"], sig["paused"], sig["recording"])
            self.last_signal = f"seek f{sig['at']}"
            return True
        return False

    def poll_remote_signals(self):
        if not self.remote_dir:
            return False
        bm_path = f"{self.remote_dir}\\bookmark.play"
        rs_path = f"{self.remote_dir}\\restart.flag"
        sk_path = f"{self.remote_dir}\\seek.flag"
        script = (
            f"if (Test-Path {ps_quote(bm_path)}) {{ "
            f"$b = [Convert]::ToBase64String([IO.File]::ReadAllBytes({ps_quote(bm_path)})); "
            f"Remove-Item -Force -ErrorAction SilentlyContinue {ps_quote(bm_path)}; "
            "[Console]::Out.WriteLine('BM:' + $b) }; "
            f"if (Test-Path {ps_quote(sk_path)}) {{ "
            f"$s = [Convert]::ToBase64String([IO.File]::ReadAllBytes({ps_quote(sk_path)})); "
            f"Remove-Item -Force -ErrorAction SilentlyContinue {ps_quote(sk_path)}; "
            "[Console]::Out.WriteLine('SEEK:' + $s) }; "
            f"if (Test-Path {ps_quote(rs_path)}) {{ "
            f"$r = [Convert]::ToBase64String([IO.File]::ReadAllBytes({ps_quote(rs_path)})); "
            f"Remove-Item -Force -ErrorAction SilentlyContinue {ps_quote(rs_path)}; "
            "[Console]::Out.WriteLine('RESTART:' + $r) }"
        )
        res = self.transport.run_ps(script, check=False)
        if res.returncode != 0:
            return False
        restart = False
        for line in res.stdout.decode("utf-8", errors="replace").splitlines():
            if line.startswith("BM:"):
                raw_text = base64.b64decode(line[3:]).decode("utf-8", errors="replace")
                frames = count_play_frames(raw_text)
                scene, _ = self.current_scene()
                base_name = f"Win {scene['name']}" if scene else "Win Bookmark"
                self.dev_state.save_bookmark(
                    {
                        "name": f"{base_name} f{frames}",
                        "note": "Saved from Windows via F9",
                        "at": frames,
                        "recordingText": raw_text,
                        "lang": self.lang_override or (scene.get("lang") if scene else ""),
                    }
                )
            elif line.startswith("SEEK:"):
                raw_text = base64.b64decode(line[5:]).decode("utf-8", errors="replace")
                if self._apply_control_signal(raw_text):
                    restart = True
            elif line.startswith("RESTART:"):
                raw_text = base64.b64decode(line[8:]).decode("utf-8", errors="replace")
                if not self._apply_control_signal(raw_text):
                    self.pending_seek = None
                    self.last_signal = "F8 restart"
                restart = True
            elif line.strip() == "RESTART":
                self.pending_seek = None
                self.last_signal = "F8 restart"
                restart = True
        return restart

    def print_scenes(self):
        _, scenes = self.current_scene()
        if not scenes:
            print("[kega dev win] scenes: (none in dev/scenes.json)", flush=True)
            return
        print("[kega dev win] scenes:", flush=True)
        for i, s in enumerate(scenes, start=1):
            mark = "*" if self.scene_selector in (s["id"], str(i)) else " "
            at_info = f" f{s['at']}" if isinstance(s.get("at"), int) else ""
            print(f"  {mark} {i}. {s['id']} ({s['name']}{at_info})", flush=True)

    def handle_command(self, line):
        cmd = line.strip()
        if not cmd:
            return True
        low = cmd.lower()
        if low in ("q", "quit", "exit"):
            return False
        if low in ("s", "scenes", "list"):
            self.print_scenes()
            return True
        if low in ("r", "restart"):
            self.pending_seek = None
            self.switch()
            return True
        if low in ("p", "pause"):
            self.paused = not self.paused
            self.switch()
            return True
        if low in ("0", "fresh", "reset"):
            self.scene_selector = None
            self.play_rel = None
            self.at_override = None
            self.pending_seek = None
            self.switch()
            return True
        _, scenes = self.current_scene()
        chosen = resolve_scene_choice(scenes, cmd)
        if chosen is not None:
            self.scene_selector = chosen["id"]
            self.play_rel = None
            self.at_override = None
            self.pending_seek = None
            self.switch()
            return True
        print(f"[kega dev win] unknown command/scene: {cmd} (s=list, r=restart, p=pause, 0=fresh, q=quit)", flush=True)
        return True

    def cleanup(self):
        try:
            self.stop_remote_exe()
            if self.remote_dir:
                self.transport.run_ps(
                    f"Unregister-ScheduledTask -TaskName {ps_quote(self.task_name)} -Confirm:$false -ErrorAction SilentlyContinue",
                    check=False,
                )
        finally:
            self.transport.close()


def main():
    parser = argparse.ArgumentParser(description="kega dev Windows native runner")
    parser.add_argument("game", help="game name or folder")
    parser.add_argument("--win", required=True, help="SSH host for Windows machine (e.g. winbox)")
    parser.add_argument("--scene", default=None, help="scene id or 1-based index from dev/scenes.json")
    parser.add_argument("--play", default=None, help="relative .play path under dev/")
    parser.add_argument("--at", type=int, default=None, help="target frame to seek to")
    parser.add_argument("--paused", action="store_true", help="start paused after seek")
    parser.add_argument("--lang", default=None, help="override language (e.g. ja, en)")
    parser.add_argument("--warp", action="store_true", help="force D3D11 WARP software renderer")
    parser.add_argument("--auto-exit", action="store_true", help="exit automatically after reaching target frame")
    parser.add_argument("--once", action="store_true", help="build, deploy, and launch once without watching")
    parser.add_argument("--no-watch", action="store_true", help="do not watch local files for rebuilds")
    parser.add_argument("--poll", type=float, default=0.6, help="poll interval seconds")
    args = parser.parse_args()

    game_name = named(args.game)
    gdir = game_dir(game_name)
    game_arg = given(game_name)

    runner = WinDevRunner(
        game_name=game_name,
        game_arg=game_arg,
        gdir=gdir,
        host=args.win,
        scene_selector=args.scene,
        play_rel=args.play,
        at_override=args.at,
        paused=args.paused,
        lang_override=args.lang,
        force_warp=args.warp,
        auto_exit=args.auto_exit,
    )

    stop = threading.Event()

    def _on_signal(_signum, _frame):
        stop.set()

    signal.signal(signal.SIGINT, _on_signal)
    signal.signal(signal.SIGTERM, _on_signal)

    try:
        if not runner.build_fn():
            return 1
        runner.sync_binaries()
        runner.sync_dev_dir()
        runner.print_scenes()
        if args.auto_exit:
            runner.launch(direct=True)
            return 0
        runner.launch()
        if args.once:
            return 0

        print("[kega dev win] hotkeys on Windows: F2/F10=Dock  F6=Pause/Play  F7=+1f  F8=Restart  F9=Save Bookmark", flush=True)
        cmd_queue = queue.Queue()
        if sys.stdin.isatty():
            print("[kega dev win] terminal: <number|scene_id> switch | r restart | p pause | 0 fresh | s scenes | q quit", flush=True)

            def _stdin_loop():
                while not stop.is_set():
                    line = sys.stdin.readline()
                    if not line:
                        break
                    cmd_queue.put(line)

            threading.Thread(target=_stdin_loop, daemon=True).start()

        last_build, last_dev = take_win_watch_snapshots(gdir)
        while not stop.is_set():
            try:
                while True:
                    line = cmd_queue.get_nowait()
                    if not runner.handle_command(line):
                        stop.set()
                        break
            except queue.Empty:
                pass
            if stop.is_set():
                break

            if not args.no_watch:
                cur_build, cur_dev = take_win_watch_snapshots(gdir)
                if cur_build != last_build:
                    last_build = cur_build
                    if runner.build_fn():
                        runner.sync_binaries()
                        runner.launch()
                    last_build, _ = take_win_watch_snapshots(gdir)
                elif cur_dev != last_dev:
                    last_dev = cur_dev
                    runner.sync_dev_dir()
                    print("[kega dev win] dev/ synced", flush=True)

            if runner.poll_remote_signals():
                reason = runner.last_signal or "restart"
                print(f"[kega dev win] {reason} requested", flush=True)
                runner.switch()

            stop.wait(args.poll)
    finally:
        if not args.once:
            runner.cleanup()
        else:
            runner.transport.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
