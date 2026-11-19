"""Web 版を配信しつつ、録画モードのページが送ってくるコマを受け取って mp4 にする。

    python3 tools/record.py <web dir> <出力 dir> [port]

ブラウザで http://localhost:<port>/?record=<名前>#<面>:<操作列> を開くと (engine/web/host.js の録画)、ページが
1 コマずつ描いて POST /frame?name=&n= に PNG を送り、POST /audio?name= に「動画の何秒目に
何が鳴るか」を送り、最後に POST /done?name= を送る。
コマは tick から決まるので、何度録っても同じ動画になる (描画の速さに左右されない)。
音はページでは鳴らさず、ここで BGM と効果音を重ねて -16 LUFS にそろえる。
"""

import json
import shutil
import subprocess
import sys
import tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

FPS = 30


def mix_inputs(log, web_dir):
    """音の記録から ffmpeg の入力と filter_complex を作る。入力 0 は映像。

    曲 (music) は次の曲の切り替えまでループし、効果音 (se) はその秒に置く (pitch は再生速度)。
    BGM は -10 dB、効果音は -6 dB ほどで重ね、最後に -16 LUFS にそろえる。
    """
    seconds = log["seconds"]
    inputs = []
    parts = []
    events = log["events"]
    musics = [e for e in events if e["type"] == "music"]
    for k, e in enumerate(musics):
        end = musics[k + 1]["at"] if k + 1 < len(musics) else seconds
        fade_out = musics[k + 1].get("fade", -1) if k + 1 < len(musics) else -1
        length = max(min(seconds, end + max(fade_out, 0)) - e["at"], 0)
        fade_in = e.get("fade", -1)
        filters = f"atrim=0:{length:.3f},"
        if fade_in > 0:
            filters += f"afade=t=in:st=0:d={fade_in:.3f},"
        if fade_out < 0:
            filters += f"afade=t=out:st={max(length - 0.3, 0):.3f}:d=0.3,"
        elif fade_out > 0:
            filters += f"afade=t=out:st={end - e['at']:.3f}:d={fade_out:.3f},"
        for f in e["files"]:
            index = len(inputs) // 4 + 1
            inputs += ["-stream_loop", "-1", "-i", str(web_dir / "audio" / f["file"])]
            delay = int(e["at"] * 1000)
            parts.append((index, filters +
                                 f"volume={0.32 * f['gain']:.3f},adelay={delay}|{delay}"))
    for e in events:
        if e["type"] != "se":
            continue
        index = len(inputs) // 4 + 1
        inputs += ["-stream_loop", "0", "-i", str(web_dir / "audio" / e["file"])]
        delay = int(e["at"] * 1000)
        pitch = e.get("pitch", 1)
        parts.append((index, f"asetrate={int(44100 * pitch)},aresample=44100,volume={0.5 * e.get('gain', 1):.3f},"
                             f"adelay={delay}|{delay}"))
    if not parts:
        inputs += ["-f", "lavfi", "-i", f"anullsrc=r=44100:cl=stereo:d={seconds:.3f}"]
        return inputs, "[1:a]anull[mix]"
    chains = [f"[{i}:a]{f}[a{n}]" for n, (i, f) in enumerate(parts)]
    labels = "".join(f"[a{n}]" for n in range(len(parts)))
    graph = ";".join(chains) + f";{labels}amix=inputs={len(parts)}:normalize=0,atrim=0:{seconds:.3f},loudnorm=I=-16:TP=-1.5[mix]"
    return inputs, graph


class Handler(SimpleHTTPRequestHandler):
    frames_root: Path
    out_dir: Path
    web_dir: Path

    # 作り直した wasm / JS をすぐ使うよう、ブラウザに覚えさせない。
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self):
        url = urlparse(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        name = "".join(c for c in query.get("name", "") if c.isalnum() or c in "-_") or "clip"
        frames = self.frames_root / name
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if url.path == "/frame":
            if query.get("n") == "0":
                shutil.rmtree(frames, ignore_errors=True)
            frames.mkdir(parents=True, exist_ok=True)
            (frames / f"{int(query['n']):05d}.png").write_bytes(body)
        elif url.path == "/audio":
            frames.mkdir(parents=True, exist_ok=True)
            (frames / "audio.json").write_bytes(body)
        elif url.path == "/done":
            out = self.out_dir / f"{name}.mp4"
            audio = frames / "audio.json"
            command = ["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", str(frames / "%05d.png")]
            if audio.exists():
                inputs, graph = mix_inputs(json.loads(audio.read_text()), self.web_dir)
                command += inputs + ["-filter_complex", graph, "-map", "0:v", "-map", "[mix]", "-c:a", "aac", "-b:a", "192k"]
            command += ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-shortest", str(out)]
            subprocess.run(command, check=True)
            print(f"wrote {out}", flush=True)
        else:
            self.send_error(404)
            return
        self.send_response(204)
        self.end_headers()


def main():
    web, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    port = int(sys.argv[3]) if len(sys.argv) > 3 else 8766
    out_dir.mkdir(parents=True, exist_ok=True)
    Handler.frames_root = Path(tempfile.mkdtemp(prefix="frames-"))
    Handler.out_dir = out_dir
    Handler.web_dir = web
    ThreadingHTTPServer.request_queue_size = 64  # 音のファイルを並べて取りに来ても断らない
    server = ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(web)))
    print(f"serving {web} on http://localhost:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
