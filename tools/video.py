"""入力列から、Web 版と同じ絵の mp4 を人手なしで作る (ブラウザの画面を開かずに)。

    python3 tools/video.py <web dir> <面 (1 始まり)> <操作列> <出力.mp4> [<幅>x<高さ>]

tools/record.py の受け取り口を別の thread で立て、ヘッドレスの Chrome で ?record=<名前>#<面>:<操作列> を開く。
ページ (engine/web/host.js の録画) が 1 コマずつ描いて送り、record.py が mp4 にしたら Chrome を閉じる。
コマは渡した経過時間だけで決まり、3D はソフトウェアの GL (SwiftShader) で描くので、何度作っても同じ動画になる。
Chrome の場所は環境変数 CHROME (無ければ macOS の Google Chrome)。待つ上限は環境変数 VIDEO_TIMEOUT (秒。無ければ 600)。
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
import record  # noqa: E402

CHROME = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
TIMEOUT = float(os.environ.get("VIDEO_TIMEOUT", "600"))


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


def main():
    web, level, inputs, out = Path(sys.argv[1]), sys.argv[2], sys.argv[3], Path(sys.argv[4])
    size = sys.argv[5] if len(sys.argv) > 5 else "1280x720"
    work = Path(tempfile.mkdtemp(prefix="video-"))
    Handler.frames_root = work / "frames"
    Handler.out_dir = work
    Handler.web_dir = web
    port = free_port()
    server = ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(web)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    profile = work / "profile"
    url = f"http://127.0.0.1:{port}/?record=clip&size={size}#{level}:{quote(inputs)}"
    chrome = subprocess.Popen(
        [
            CHROME,
            "--headless=new",
            "--mute-audio",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            f"--window-size={size.replace('x', ',')}",
            "--no-first-run",
            "--no-default-browser-check",
            f"--user-data-dir={profile}",
            url,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    clip = work / "clip.mp4"
    started = time.time()
    try:
        while not finished.wait(0.5):
            if time.time() - started > TIMEOUT:
                raise SystemExit(f"timed out after {TIMEOUT}s: {url}")
            if chrome.poll() is not None:
                raise SystemExit("chrome exited before the video was written")
    finally:
        chrome.terminate()
        chrome.wait()
        server.shutdown()
    out.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(clip), out)
    frames = len(list((work / "frames" / "clip").glob("*.png")))
    shutil.rmtree(work, ignore_errors=True)
    print(f"{out}: {frames} frames, {frames / record.FPS:.1f}s")


if __name__ == "__main__":
    main()
