"""Web 版を配信しつつ、録画モードのページが送ってくるコマを受け取って mp4 にする。

    python3 tools/record.py <web dir> <出力 dir> [port]

ブラウザで http://localhost:<port>/?record=<名前>#<面>:<操作列> を開くと (engine/web/host.js の録画)、ページが
生 RGBA コマ列をチャンクで POST /frames?name=&n=&w=&h=&count= へ送り (ffmpeg の rawvideo パイプへ直結して並列エンコード)、
POST /audio?name= に「動画の何秒目に何が鳴るか」を送り、最後に POST /done?name= を送る (従来の PNG 1 コマずつ POST /frame も互換維持)。
コマは tick から決まるので、何度録っても同じ動画になる (描画の速さに左右されない)。
音はページでは鳴らさず、ここで BGM と効果音を重ねて -16 LUFS にそろえる。
"""

import array
import ctypes
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import wave
from collections import Counter
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

FPS = 30
OUT_RATE = 44100

_SE_MIX_C = r"""
#include <stdint.h>

void pcm16_to_f32(const int16_t *pcm, float *out, int64_t frames, int32_t ch) {
    const float inv = 1.0f / (32768.0f * (float)ch);
    if (ch == 1) {
        for (int64_t i = 0; i < frames; i++) {
            out[i] = (float)pcm[i] * inv;
        }
    } else {
        for (int64_t i = 0; i < frames; i++) {
            int64_t acc = 0;
            const int64_t base = i * ch;
            for (int32_t c = 0; c < ch; c++) acc += pcm[base + c];
            out[i] = (float)acc * inv;
        }
    }
}

void mix_se_f32(float *dst, int64_t n_total, const float *src, int64_t n_src,
                int64_t base, int64_t n_out, double step, float gain) {
    if (base < 0 || base >= n_total || n_src < 2 || n_out <= 0) return;
    if (base + n_out >= n_total) n_out = n_total - base - 1;
    double pos = 0.0;
    for (int64_t i = 0; i < n_out; i++) {
        int64_t idx = (int64_t)pos;
        if (idx + 1 >= n_src) break;
        float frac = (float)(pos - (double)idx);
        dst[base + i] += (src[idx] + (src[idx + 1] - src[idx]) * frac) * gain;
        pos += step;
    }
}
"""

_NATIVE_LIB = None
_NATIVE_TRIED = False
_NATIVE_LOCK = threading.Lock()


def _load_native_mixer():
    global _NATIVE_LIB, _NATIVE_TRIED
    if _NATIVE_TRIED:
        return _NATIVE_LIB
    with _NATIVE_LOCK:
        if _NATIVE_TRIED:
            return _NATIVE_LIB
        _NATIVE_TRIED = True
        cc = shutil.which("cc") or shutil.which("clang") or shutil.which("gcc")
        if not cc:
            return None
        digest = hashlib.sha256(_SE_MIX_C.encode("utf-8")).hexdigest()[:16]
        ext = ".dylib" if sys.platform == "darwin" else ".so"
        cache_dir = Path(__file__).resolve().parent.parent / "build" / ".cache"
        try:
            cache_dir.mkdir(parents=True, exist_ok=True)
        except OSError:
            cache_dir = Path(tempfile.gettempdir()) / "kega-cache"
            cache_dir.mkdir(parents=True, exist_ok=True)
        lib_path = cache_dir / f"se_mix_{digest}{ext}"
        if not lib_path.is_file():
            tmp_c = cache_dir / f"se_mix_{digest}_{os.getpid()}.c"
            tmp_so = cache_dir / f"se_mix_{digest}_{os.getpid()}{ext}"
            try:
                tmp_c.write_text(_SE_MIX_C, encoding="utf-8")
                flags = ["-O3", "-shared", "-fPIC", str(tmp_c), "-o", str(tmp_so)]
                res = subprocess.run([cc, *flags], capture_output=True)
                if res.returncode == 0 and tmp_so.is_file():
                    os.replace(tmp_so, lib_path)
            except OSError:
                return None
            finally:
                tmp_c.unlink(missing_ok=True)
                tmp_so.unlink(missing_ok=True)
        if not lib_path.is_file():
            return None
        try:
            lib = ctypes.CDLL(str(lib_path))
            lib.pcm16_to_f32.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int64, ctypes.c_int32]
            lib.pcm16_to_f32.restype = None
            lib.mix_se_f32.argtypes = [
                ctypes.c_void_p, ctypes.c_int64,
                ctypes.c_void_p, ctypes.c_int64,
                ctypes.c_int64, ctypes.c_int64,
                ctypes.c_double, ctypes.c_float,
            ]
            lib.mix_se_f32.restype = None
            _NATIVE_LIB = lib
        except OSError:
            _NATIVE_LIB = None
        return _NATIVE_LIB


def sample_rate(path: Path) -> int:
    """音声ファイルの実サンプリング周波数 (Hz) を返す。読めなければ 44100。"""
    if path.suffix.lower() == ".wav":
        try:
            with wave.open(str(path), "rb") as w:
                sr = w.getframerate()
                if sr > 0:
                    return sr
        except (wave.Error, OSError):
            pass
    try:
        out = subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "a:0",
                "-show_entries",
                "stream=sample_rate",
                "-of",
                "csv=p=0",
                str(path),
            ],
            text=True,
        ).strip()
        if out:
            sr = int(out.splitlines()[0])
            if sr > 0:
                return sr
    except (subprocess.SubprocessError, ValueError, OSError):
        pass
    return OUT_RATE


def load_wav_samples(path: Path):
    """16-bit PCM WAV を (sample_rate, モノラル float32 array) で読む。非対応形式は None。"""
    if path.suffix.lower() != ".wav" or not path.exists():
        return None
    try:
        with wave.open(str(path), "rb") as w:
            if w.getcomptype() != "NONE" or w.getsampwidth() != 2:
                return None
            sr = w.getframerate()
            ch = w.getnchannels()
            raw = w.readframes(w.getnframes())
    except (wave.Error, OSError):
        return None
    if sr <= 0 or ch <= 0:
        return None
    pcm = array.array("h")
    pcm.frombytes(raw)
    if sys.byteorder != "little":
        pcm.byteswap()
    frames = len(pcm) // ch
    if frames <= 0:
        return sr, array.array("f")
    native = _load_native_mixer()
    if native is not None:
        out = array.array("f", bytes(frames * 4))
        native.pcm16_to_f32(pcm.buffer_info()[0], out.buffer_info()[0], frames, ch)
        return sr, out
    try:
        import numpy as np  # type: ignore

        arr = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) * (1.0 / 32768.0)
        if ch > 1:
            arr = arr[: frames * ch].reshape(frames, ch).mean(axis=1)
        out = array.array("f")
        out.frombytes(arr.astype("<f4", copy=False).tobytes())
        return sr, out
    except ImportError:
        pass
    inv = 1.0 / 32768.0
    if ch == 1:
        return sr, array.array("f", (s * inv for s in pcm))
    inv_ch = inv / ch
    return sr, array.array("f", (sum(pcm[i * ch : (i + 1) * ch]) * inv_ch for i in range(frames)))


def mix_wav_se(events, audio_dir: Path, seconds: float, out_rate: int = OUT_RATE):
    """16-bit WAV の SE イベントを各 WAV の実レートで 44100 Hz float32 に合成する。

    WAV 以外や非対応形式の SE は rest として返し、ffmpeg 側で実レート指定して混ぜる。
    """
    se_events = [e for e in events if e.get("type") == "se"]
    cache = {}
    wav_events = []
    rest = []
    for e in se_events:
        fname = str(e.get("file", ""))
        if fname not in cache:
            cache[fname] = load_wav_samples(audio_dir / fname)
        if cache[fname] is not None:
            wav_events.append(e)
        else:
            rest.append(e)
    if not wav_events:
        return None, rest

    n_total = max(1, int(seconds * out_rate) + out_rate)
    buf = array.array("f", bytes(n_total * 4))
    bucket_counts = Counter((round(float(e.get("at", 0.0)), 4), str(e.get("file", ""))) for e in wav_events)
    bucket_seen = Counter()
    frame_sec = 1.0 / FPS
    native = _load_native_mixer()
    dst_ptr = buf.buffer_info()[0] if native is not None else 0

    np_mod = None
    np_buf = None
    np_cache = {}
    if native is None:
        try:
            import numpy as np  # type: ignore

            np_mod = np
            np_buf = np.zeros(n_total, dtype=np.float32)
        except ImportError:
            pass

    for e in wav_events:
        fname = str(e.get("file", ""))
        sr, samples = cache[fname]
        n_src = len(samples)
        if n_src < 2:
            continue
        pitch = max(0.05, float(e.get("pitch", 1.0)))
        gain = 0.5 * float(e.get("gain", 1.0))
        if gain <= 0.0:
            continue
        at = float(e.get("at", 0.0))
        key = (round(at, 4), fname)
        dup_n = bucket_counts[key]
        dup_i = bucket_seen[key]
        bucket_seen[key] = dup_i + 1
        if dup_n > 1:
            at += (dup_i * frame_sec) / dup_n
        base = int(at * out_rate)
        if base >= n_total or base < 0:
            continue
        step = (sr * pitch) / out_rate
        n_out = int((n_src - 1) / step)
        if base + n_out >= n_total:
            n_out = n_total - base - 1
        if n_out <= 0:
            continue
        if native is not None:
            native.mix_se_f32(dst_ptr, n_total, samples.buffer_info()[0], n_src, base, n_out, step, gain)
        elif np_mod is not None:
            if fname not in np_cache:
                np_cache[fname] = np_mod.frombuffer(samples, dtype=np_mod.float32)
            src = np_cache[fname]
            pos = np_mod.arange(n_out, dtype=np_mod.float64) * step
            idx = pos.astype(np_mod.intp)
            frac = (pos - idx).astype(np_mod.float32)
            np_buf[base : base + n_out] += (src[idx] + (src[idx + 1] - src[idx]) * frac) * gain
        else:
            pos = 0.0
            for i in range(n_out):
                idx = int(pos)
                frac = pos - idx
                buf[base + i] += (samples[idx] + (samples[idx + 1] - samples[idx]) * frac) * gain
                pos += step

    if np_mod is not None and np_buf is not None:
        buf = array.array("f")
        buf.frombytes(np_buf.astype("<f4", copy=False).tobytes())
    return buf, rest


def mix_inputs(log, web_dir, scratch_dir=None):
    """音の記録から ffmpeg の入力と filter_complex を作る。入力 0 は映像。

    曲 (music) は次の曲の切り替えまでループし、効果音 (se) は各ファイルの実サンプリング周波数で
    再生速度 (pitch) を掛けて置く。BGM は -10 dB、効果音は -6 dB ほどで重ね、最後に -16 LUFS にそろえる。
    scratch_dir を渡すと 16-bit WAV の効果音を 1 本の float32 PCM に事前合成し、多数の SE でも安定する。
    """
    web_dir = Path(web_dir)
    audio_dir = web_dir / "audio"
    seconds = float(log["seconds"])
    inputs = []
    parts = []
    in_idx = 1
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
            inputs += ["-stream_loop", "-1", "-i", str(audio_dir / f["file"])]
            delay = int(e["at"] * 1000)
            parts.append((
                in_idx,
                filters + f"aresample={OUT_RATE},aformat=channel_layouts=stereo,"
                          f"volume={0.32 * f['gain']:.3f},adelay={delay}|{delay}",
            ))
            in_idx += 1

    if scratch_dir is not None:
        se_buf, rest_se = mix_wav_se(events, audio_dir, seconds)
        if se_buf is not None:
            se_raw = Path(scratch_dir) / "se_mix.f32"
            with se_raw.open("wb") as fp:
                se_buf.tofile(fp)
            inputs += ["-f", "f32le", "-ar", str(OUT_RATE), "-ac", "1", "-i", str(se_raw)]
            parts.append((in_idx, "aformat=channel_layouts=stereo"))
            in_idx += 1
    else:
        rest_se = [e for e in events if e["type"] == "se"]

    rate_cache = {}
    for e in rest_se:
        fname = e["file"]
        fpath = audio_dir / fname
        if fname not in rate_cache:
            rate_cache[fname] = sample_rate(fpath)
        sr = rate_cache[fname]
        inputs += ["-stream_loop", "0", "-i", str(fpath)]
        delay = int(e["at"] * 1000)
        pitch = max(0.05, float(e.get("pitch", 1)))
        parts.append((
            in_idx,
            f"asetrate={int(round(sr * pitch))},aresample={OUT_RATE},aformat=channel_layouts=stereo,"
            f"volume={0.5 * e.get('gain', 1):.3f},adelay={delay}|{delay}",
        ))
        in_idx += 1

    if not parts:
        inputs += ["-f", "lavfi", "-i", f"anullsrc=r={OUT_RATE}:cl=stereo:d={seconds:.3f}"]
        return inputs, "[1:a]anull[mix]"
    chains = [f"[{i}:a]{f}[a{n}]" for n, (i, f) in enumerate(parts)]
    labels = "".join(f"[a{n}]" for n in range(len(parts)))
    graph = ";".join(chains) + f";{labels}amix=inputs={len(parts)}:normalize=0,atrim=0:{seconds:.3f},loudnorm=I=-16:TP=-1.5[mix]"
    return inputs, graph


def video_encoder_args() -> list[str]:
    if sys.platform == "darwin":
        return ["-c:v", "h264_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"]
    return ["-c:v", "libx264", "-pix_fmt", "yuv420p"]


class _StreamEncoder:
    """生 RGBA チャンクを受け取って ffmpeg rawvideo パイプでリアルタイムに映像 mp4 へ焼く。"""

    def __init__(self, video_path: Path, width: int, height: int):
        self.video_path = video_path
        self.width = width
        self.height = height
        self.frames = 0
        self.lock = threading.Lock()
        self.proc = subprocess.Popen(
            [
                "ffmpeg", "-y", "-loglevel", "error",
                "-f", "rawvideo", "-pix_fmt", "rgba",
                "-s", f"{width}x{height}", "-r", str(FPS),
                "-i", "pipe:0",
                *video_encoder_args(),
                "-movflags", "+faststart",
                str(video_path),
            ],
            stdin=subprocess.PIPE,
        )

    def write(self, data: bytes, count: int):
        with self.lock:
            if self.proc.stdin is None:
                raise RuntimeError("encoder stdin closed")
            self.proc.stdin.write(data)
            self.frames += count

    def finish(self):
        with self.lock:
            if self.proc.stdin is not None:
                self.proc.stdin.close()
                self.proc.stdin = None
            rc = self.proc.wait()
            if rc != 0:
                raise subprocess.CalledProcessError(rc, self.proc.args)
            return self.frames

    def abort(self):
        with self.lock:
            if self.proc.stdin is not None:
                try:
                    self.proc.stdin.close()
                except OSError:
                    pass
                self.proc.stdin = None
            if self.proc.poll() is None:
                self.proc.terminate()
                try:
                    self.proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    self.proc.kill()
                    self.proc.wait()


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    frames_root: Path
    out_dir: Path
    web_dir: Path
    encoders: dict = {}
    frame_counts: dict = {}
    enc_lock = threading.Lock()

    @classmethod
    def reset_state(cls):
        with cls.enc_lock:
            for enc in cls.encoders.values():
                enc.abort()
            cls.encoders = {}
            cls.frame_counts = {}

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
        if url.path == "/frames":
            n = int(query.get("n", "0"))
            width = int(query["w"])
            height = int(query["h"])
            count = int(query.get("count", "1"))
            with self.enc_lock:
                if n == 0:
                    old = self.encoders.pop(name, None)
                    if old is not None:
                        old.abort()
                    shutil.rmtree(frames, ignore_errors=True)
                    frames.mkdir(parents=True, exist_ok=True)
                    enc = _StreamEncoder(frames / "video.mp4", width, height)
                    self.encoders[name] = enc
                    self.frame_counts[name] = 0
                else:
                    enc = self.encoders[name]
            enc.write(body, count)
            with self.enc_lock:
                self.frame_counts[name] = self.frame_counts.get(name, 0) + count
        elif url.path == "/frame":
            if query.get("n") == "0":
                with self.enc_lock:
                    old = self.encoders.pop(name, None)
                    if old is not None:
                        old.abort()
                    self.frame_counts[name] = 0
                shutil.rmtree(frames, ignore_errors=True)
            frames.mkdir(parents=True, exist_ok=True)
            (frames / f"{int(query['n']):05d}.png").write_bytes(body)
            with self.enc_lock:
                self.frame_counts[name] = self.frame_counts.get(name, 0) + 1
        elif url.path == "/audio":
            frames.mkdir(parents=True, exist_ok=True)
            (frames / "audio.json").write_bytes(body)
        elif url.path == "/done":
            out = self.out_dir / f"{name}.mp4"
            audio = frames / "audio.json"
            with self.enc_lock:
                enc = self.encoders.pop(name, None)
            if enc is not None:
                enc.finish()
                video_only = enc.video_path
                if audio.exists():
                    inputs, graph = mix_inputs(json.loads(audio.read_text()), self.web_dir, frames)
                    command = [
                        "ffmpeg", "-y", "-loglevel", "error",
                        "-i", str(video_only),
                        *inputs,
                        "-filter_complex", graph,
                        "-map", "0:v", "-map", "[mix]",
                        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
                        "-movflags", "+faststart", "-shortest",
                        str(out),
                    ]
                    subprocess.run(command, check=True)
                else:
                    shutil.move(str(video_only), str(out))
            else:
                command = ["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", str(frames / "%05d.png")]
                if audio.exists():
                    inputs, graph = mix_inputs(json.loads(audio.read_text()), self.web_dir, frames)
                    command += inputs + ["-filter_complex", graph, "-map", "0:v", "-map", "[mix]", "-c:a", "aac", "-b:a", "192k"]
                command += [*video_encoder_args(), "-movflags", "+faststart", "-shortest", str(out)]
                subprocess.run(command, check=True)
            print(f"wrote {out}", flush=True)
        else:
            self.send_error(404)
            return
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()


def main():
    web, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    port = int(sys.argv[3]) if len(sys.argv) > 3 else 8766
    out_dir.mkdir(parents=True, exist_ok=True)
    Handler.reset_state()
    Handler.frames_root = Path(tempfile.mkdtemp(prefix="frames-"))
    Handler.out_dir = out_dir
    Handler.web_dir = web
    ThreadingHTTPServer.request_queue_size = 64  # 音のファイルを並べて取りに来ても断らない
    server = ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(web)))
    print(f"serving {web} on http://localhost:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
