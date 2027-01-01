#!/usr/bin/env python3
"""tools/dev_win.py のシーン解決・起動スクリプト生成・pak 差分スキップ・F8/F9 リモート信号回収を検証する。"""

import base64
import contextlib
import io
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import dev_win  # noqa: E402


class FakeTransport:
    def __init__(self):
        self.ps_calls = []
        self.cmd_calls = []
        self.scp_calls = []
        self.events = []
        self.remote_hash = ""
        self.next_poll_stdout = b""
        self.switch_reply = b"SWITCHED"
        self.sent = {}
        self.closed = False

    def run_ps(self, script, *, stdin_bytes=None, check=True):
        self.ps_calls.append(script)
        if "Stop-Process" in script:
            self.events.append("stop")
        if script.strip() == "[Console]::Out.Write((Get-Item -LiteralPath $env:TEMP).FullName)":
            return subprocess.CompletedProcess([], 0, b"C:\\Users\\dev\\AppData\\Local\\Temp", b"")
        if "Get-Content -Raw" in script and ".sha256" in script:
            return subprocess.CompletedProcess([], 0, self.remote_hash.encode("utf-8"), b"")
        if "WriteAllText" in script and ".sha256" in script:
            start = script.rfind(", '") + 3
            end = script.rfind("')")
            self.remote_hash = script[start:end]
            return subprocess.CompletedProcess([], 0, b"", b"")
        if "SWITCHED" in script:
            self.events.append("switch")
            return subprocess.CompletedProcess([], 0, self.switch_reply, b"")
        if "BM:" in script and "RESTART" in script:
            out = self.next_poll_stdout
            self.next_poll_stdout = b""
            return subprocess.CompletedProcess([], 0, out, b"")
        return subprocess.CompletedProcess([], 0, b"", b"")

    def run_cmd(self, remote_args, *, stdin_bytes=None, check=True):
        self.cmd_calls.append((remote_args, len(stdin_bytes or b"")))
        return subprocess.CompletedProcess([], 0, b"", b"")

    def scp_to(self, local_path, remote_win_path):
        self.scp_calls.append((Path(local_path).name, remote_win_path))
        self.sent[Path(local_path).name] = Path(local_path).read_bytes()
        self.events.append(f"scp:{Path(local_path).name}")

    def close(self):
        self.closed = True


def main():
    assert dev_win.count_play_frames("lang ja\nframes 12\nevent 1 13 0 0\ndt 20000\nframes 5\n") == 18
    assert dev_win.encode_scenes_env([
        {"id": "intro", "name": "Intro|Stage=1"},
        {"id": "boss", "name": "Boss"},
    ]) == "intro=Intro Stage-1|boss=Boss"
    assert dev_win.encode_scene_meta_env([
        {"id": "intro", "name": "Intro", "at": 42, "note": "Opening;demo"},
        {"id": "bm1", "name": "Saved", "at": 120, "source": "bookmark", "note": "Check|hit"},
    ]) == "42;preset;Opening,demo|120;bookmark;Check hit"
    many = [{"id": f"room-{i:02}", "name": "場面" * 12, "at": 60, "note": "説明" * 32} for i in range(70)]
    assert dev_win.encode_scenes_env(many).count("|") == 63
    assert dev_win.encode_scene_meta_env(many).count("|") == 63
    longest = dev_win.build_run_cmd("demo.exe", {"KEGA_DEV_SCENES": dev_win.encode_scenes_env(many), "KEGA_DEV_SCENE_META": dev_win.encode_scene_meta_env(many)})
    assert max(map(len, longest.splitlines())) < 8191
    assert dev_win.parse_control_signal("restart") == {"kind": "restart"}
    assert dev_win.parse_control_signal("blank\n") == {"kind": "blank"}
    assert dev_win.parse_control_signal("scene boss\n") == {"kind": "scene", "scene_id": "boss"}
    parsed_seek = dev_win.parse_control_signal("seek 42 1\r\n---\r\nlang ja\r\nframes 60\r\n")
    assert parsed_seek == {"kind": "seek", "at": 42, "paused": True, "recording": "lang ja\nframes 60\n"}
    assert dev_win.parse_control_signal("seek -5 1\n---\n") is None
    assert dev_win.parse_control_signal("") is None
    cmd_text = dev_win.build_run_cmd("demo.exe", {"KEGA_DEV": "1", "KEGA_DEV_SCENE": 'a%b"c\n'})
    assert 'chcp 65001 >nul' in cmd_text
    assert 'set "KEGA_DEV=1"' in cmd_text
    assert 'set "KEGA_DEV_SCENE=a%%bc"' in cmd_text
    assert 'start "" "%~dp0demo.exe"' in cmd_text

    with tempfile.TemporaryDirectory(prefix="kega-dev-win-test-") as tmp:
        root = Path(tmp)
        gdir = root / "sample"
        (gdir / "dev").mkdir(parents=True)
        (gdir / "dev" / "mid.play").write_text("lang ja\nframes 10\nevent 1 39 0 0\nframes 5\n", encoding="utf-8")
        (gdir / "dev" / "scenes.json").write_text(
            json.dumps(
                {
                    "version": 1,
                    "scenes": [
                        {"id": "mid", "name": "Mid", "recording": "mid.play", "at": 15, "lang": "ja"},
                    ],
                }
            ),
            encoding="utf-8",
        )
        out_dir = root / "build-win"
        out_dir.mkdir()
        (out_dir / "sample.exe").write_bytes(b"MZfake-exe")
        (out_dir / "sample.pak").write_bytes(b"KEGAPAK-v1")

        transport = FakeTransport()
        runner = dev_win.WinDevRunner(
            game_name="sample",
            game_arg="sample",
            gdir=gdir,
            host="winbox",
            transport=transport,
            scene_selector="1",
            paused=True,
            build_fn=lambda: True,
        )
        runner.win_out_dir = out_dir

        scene, scenes = runner.current_scene()
        assert scene is not None and scene["id"] == "mid" and len(scenes) == 1

        env = dev_win.resolve_launch_env(
            remote_dir=r"C:\Users\dev\AppData\Local\Temp\kega-dev\sample",
            dev_dir=gdir / "dev",
            scene=scene,
            scenes=scenes,
            paused=True,
        )
        assert env["KEGA_DEV"] == "1"
        assert env["KEGA_DEV_AT"] == "15"
        assert env["KEGA_DEV_PAUSED"] == "1"
        assert env["KEGA_DEV_LANG"] == "ja"
        assert env["KEGA_DEV_PLAY"].endswith(r"\dev\mid.play")
        assert env["KEGA_DEV_SEEK_OUT"].endswith(r"\seek.flag")
        assert env["KEGA_DEV_SCENES"] == "mid=Mid"
        assert env["KEGA_DEV_SCENE_META"] == "15;preset;"

        runner.sync_binaries()
        assert [name for name, _ in transport.scp_calls] == ["sample.exe", "sample.pak"], transport.scp_calls
        assert transport.events[:2] == ["stop", "scp:sample.exe"], transport.events
        assert any("IO.File]::Open" in s for s in transport.ps_calls), transport.ps_calls

        transport.scp_calls.clear()
        transport.events.clear()
        runner.sync_binaries()
        assert [name for name, _ in transport.scp_calls] == ["sample.exe"], transport.scp_calls
        assert transport.events == ["stop", "scp:sample.exe"], transport.events

        runner.sync_dev_dir()
        assert any(remote.endswith("dev.tar") for _, remote in transport.scp_calls)
        assert any("& tar -xf" in s for s in transport.ps_calls)

        runner.launch()
        assert any("Register-ScheduledTask" in s and "LogonType Interactive" in s for s in transport.ps_calls)

        try:
            dev_win.resolve_launch_env(
                remote_dir=r"C:\Users\dev\AppData\Local\Temp\kega-dev\sample",
                dev_dir=gdir / "dev",
                play_rel=r"..\..\secret.play",
            )
            raise AssertionError("expected ValueError for traversal")
        except ValueError:
            pass

        bm_body = "lang ja\nframes 20\nevent 1 39 0 0\nframes 4\n"
        bm_b64 = base64.b64encode(bm_body.encode("utf-8")).decode("ascii")
        transport.next_poll_stdout = f"BM:{bm_b64}\nRESTART\n".encode("utf-8")
        want_restart = runner.poll_remote_signals()
        assert want_restart is True
        updated = json.loads((gdir / "dev" / "scenes.json").read_text(encoding="utf-8"))
        assert len(updated["scenes"]) == 2
        bm_entry = updated["scenes"][1]
        assert bm_entry["at"] == 24 and bm_entry["source"] == "bookmark"
        assert "winbox" not in bm_entry["note"]
        assert (gdir / "dev" / bm_entry["recording"]).read_text(encoding="utf-8") == bm_body

        seek_payload = "seek 7 1\n---\nlang ja\nframes 20\n"
        seek_b64 = base64.b64encode(seek_payload.encode("utf-8")).decode("ascii")
        transport.next_poll_stdout = f"SEEK:{seek_b64}\n".encode("utf-8")
        assert runner.poll_remote_signals() is True
        assert runner.pending_seek == (7, True, "lang ja\nframes 20\n")
        transport.ps_calls.clear()
        runner.launch()
        assert transport.sent["seek.play"] == b"lang ja\nframes 20\n"
        decoded_cmd = transport.sent["run.cmd"].decode("utf-8")
        assert 'set "KEGA_DEV_AT=7"' in decoded_cmd
        assert 'set "KEGA_DEV_PAUSED=1"' in decoded_cmd
        assert "\\seek.play" in decoded_cmd
        assert "KEGA_DEV_SCENES=" in decoded_cmd
        assert "\\next.env" in decoded_cmd

        transport.events.clear()
        runner.switch()
        assert transport.events == ["scp:seek.play", "scp:next.tmp", "switch"], transport.events
        settings = dict(line.split("=", 1) for line in transport.sent["next.tmp"].decode("utf-8").splitlines())
        assert settings["KEGA_DEV_AT"] == "7" and settings["KEGA_DEV_PAUSED"] == "1", settings
        assert settings["KEGA_DEV_PLAY"].endswith("\\seek.play"), settings

        for reply, hinted in ((b"IGNORED", True), (b"", False)):
            transport.events.clear()
            transport.switch_reply = reply
            told = io.StringIO()
            with contextlib.redirect_stdout(told):
                runner.switch()
            assert transport.events[2:] == ["switch", "scp:seek.play", "stop", "scp:run.cmd"], transport.events
            assert (dev_win.SWITCH_HINT in told.getvalue()) == hinted, told.getvalue()
        transport.switch_reply = b"SWITCHED"

        scene_payload = f"scene {bm_entry['id']}\n"
        scene_b64 = base64.b64encode(scene_payload.encode("utf-8")).decode("ascii")
        transport.next_poll_stdout = f"SEEK:{scene_b64}\n".encode("utf-8")
        assert runner.poll_remote_signals() is True
        assert runner.scene_selector == bm_entry["id"]
        assert runner.pending_seek is None

        assert runner.handle_command("0") is True
        assert runner.scene_selector is None
        assert runner.handle_command("q") is False
        runner.cleanup()
        assert transport.closed is True

    print("dev_win: ok")


if __name__ == "__main__":
    main()
