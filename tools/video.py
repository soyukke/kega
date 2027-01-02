"""入力列から、Web 版と同じ絵の mp4 を人手なしで作る (ブラウザの画面を開かずに)。

    python3 tools/video.py <web dir> <面 (1 始まり)> <操作列> <出力.mp4> [<幅>x<高さ>]

tools/record.py の受け取り口を別の thread で立て、ヘッドレスの Chrome で ?record=<名前>#<面>:<操作列> を開く。
ページ (engine/web/host.js の録画) が生 RGBA コマ列をチャンク転送し、record.py が ffmpeg パイプ直結で mp4 にしたら Chrome を閉じる。
macOS 実機では既定 (VIDEO_GL=auto) でハードウェア GPU (Metal ANGLE) を使い高速描画する (失敗時は SwiftShader へフォールバック)。
クロス環境での完全ソフトウェア決定論が要る時は環境変数 VIDEO_GL=swiftshader を指定する。
Chrome の場所は環境変数 CHROME (無ければ macOS の Google Chrome)。待つ上限は環境変数 VIDEO_TIMEOUT (秒。無ければ 600)。
音声ログ JSON の保存先は環境変数 VIDEO_AUDIO_LOG。
"""

import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chrome import chrome_binary, chrome_headless_args, chrome_profile, save_shader_cache  # noqa: E402
import record  # noqa: E402

TIMEOUT = float(os.environ.get("VIDEO_TIMEOUT", "600"))
VIDEO_GL = os.environ.get("VIDEO_GL", "auto").strip().lower()


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


finished = threading.Event()


class Handler(record.Handler):
    """record.py の受け取り口。mp4 を書き終えたら finished を立てる。"""

    def do_POST(self):
        super().do_POST()
        if self.path.startswith("/done"):
            finished.set()

    def log_message(self, *args):
        pass


def gl_flags(backend: str):
    if backend == "metal":
        return ["--use-angle=metal", "--ignore-gpu-blocklist"]
    return ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


def run_chrome_once(url: str, size: str, profile: Path, backend: str) -> bool:
    finished.clear()
    chrome = subprocess.Popen(
        chrome_headless_args(
            chrome_binary(),
            *gl_flags(backend),
            f"--window-size={size.replace('x', ',')}",
            "--no-first-run",
            "--no-default-browser-check",
            f"--user-data-dir={profile}",
            url,
        ),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    started = time.time()
    try:
        while not finished.wait(0.2):
            if time.time() - started > TIMEOUT:
                raise SystemExit(f"timed out after {TIMEOUT}s: {url}")
            if chrome.poll() is not None:
                return False
        return True
    finally:
        chrome.terminate()
        try:
            chrome.wait(timeout=10)
        except subprocess.TimeoutExpired:
            chrome.kill()
            chrome.wait()


class VideoServer(ThreadingHTTPServer):
    request_queue_size = 128
    allow_reuse_address = True
    daemon_threads = True


def main():
    web, level, inputs, out = Path(sys.argv[1]), sys.argv[2], sys.argv[3], Path(sys.argv[4])
    size = sys.argv[5] if len(sys.argv) > 5 else "1280x720"
    work = Path(tempfile.mkdtemp(prefix="video-"))
    Handler.reset_state()
    Handler.frames_root = work / "frames"
    Handler.out_dir = work
    Handler.web_dir = web
    port = free_port()
    server = VideoServer(("127.0.0.1", port), partial(Handler, directory=str(web)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{port}/?record=clip&size={size}&mute=1#{level}:{quote(inputs)}"
    clip = work / "clip.mp4"
    backends = (
        ["metal", "swiftshader"]
        if (VIDEO_GL == "auto" and sys.platform == "darwin")
        else [VIDEO_GL if VIDEO_GL in ("metal", "swiftshader") else "swiftshader"]
    )
    try:
        ok = False
        binary = chrome_binary()
        for idx, backend in enumerate(backends):
            use_gpu = backend == "metal"
            with chrome_profile(use_gpu=use_gpu, binary=binary) as profile:
                ok = run_chrome_once(url, size, profile, backend)
                if ok and clip.is_file():
                    if use_gpu:
                        save_shader_cache(profile, binary=binary)
                    break
            Handler.reset_state()
            if idx + 1 < len(backends):
                print(f"video: {backend} failed, falling back to {backends[idx + 1]}", file=sys.stderr)
        if not ok or not clip.is_file():
            raise SystemExit("chrome exited before the video was written")
        out.parent.mkdir(parents=True, exist_ok=True)
        if audio_log := os.environ.get("VIDEO_AUDIO_LOG"):
            target = Path(audio_log)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(Handler.frames_root / "clip" / "audio.json", target)
        shutil.move(str(clip), out)
    finally:
        frames = Handler.frame_counts.get("clip", 0)
        Handler.reset_state()
        server.shutdown()
        shutil.rmtree(work, ignore_errors=True)
    print(f"{out}: {frames} frames, {frames / record.FPS:.1f}s")


if __name__ == "__main__":
    main()
