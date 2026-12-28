#!/usr/bin/env python3
"""tools/record.py の音声合成を確かめる。

- 22050 Hz / 48000 Hz の WAV 効果音が 44100 Hz 固定で 2 倍速・変速にならず、
  実サンプリング周波数どおりの高さと長さで鳴ること。
- scratch_dir ありで 500 件の WAV SE を混ぜても ffmpeg 入力が 1 本にまとまること。
- 同じ 30fps コマ内の重複 SE が 1 コマ内に分散され、2 発の立ち上がりが残ること。
"""

from __future__ import annotations

import json
import math
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import record  # noqa: E402


def write_sine_wav(path: Path, sr: int, freq: float, dur: float, amp: int = 20000) -> None:
    n = int(sr * dur)
    pcm = struct.pack(f"<{n}h", *(int(amp * math.sin(2.0 * math.pi * freq * i / sr)) for i in range(n)))
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm)


def write_click_wav(path: Path, sr: int, dur: float = 0.008) -> None:
    n = int(sr * dur)
    pcm = struct.pack(f"<{n}h", *(int(28000 * (1.0 - i / n)) for i in range(n)))
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm)


def render_mix_f32(log: dict, web_dir: Path, scratch_dir: Path | None) -> list[float]:
    inputs, graph = record.mix_inputs(log, web_dir, scratch_dir)
    # 入力 0 は映像のダミー (無音の null 映像ではなく 1 コマ色画像) にして index を合わせる
    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "lavfi", "-i", f"color=c=black:s=16x16:d={log['seconds']:.3f}:r=30",
        *inputs,
        "-filter_complex", graph,
        "-map", "[mix]",
        "-ac", "1", "-ar", str(record.OUT_RATE), "-f", "s16le", "-",
    ]
    raw = subprocess.check_output(cmd)
    n = len(raw) // 2
    samples = struct.unpack(f"<{n}h", raw)
    return [s / 32768.0 for s in samples]


def est_freq(samples: list[float], t0: float, t1: float, sr: int = record.OUT_RATE) -> float:
    seg = samples[int(t0 * sr):int(t1 * sr)]
    crossings = sum(1 for a, b in zip(seg, seg[1:]) if a <= 0.0 < b)
    return crossings / (t1 - t0)


def check_silent_tail(web: Path, scratch: Path) -> None:
    log = {
        "seconds": 1.0,
        "events": [
            {"type": "music", "at": 0.0, "files": [{"file": "tone48k.wav", "gain": 1.0}]},
            {"type": "music", "at": 0.25, "files": []},
        ],
    }
    (scratch / "audio.json").write_text(json.dumps(log))
    video = scratch / "video.mp4"
    out = scratch / "out.mp4"
    encoder = record._StreamEncoder(video, 32, 32)
    frames = record.FPS + 6
    encoder.write(bytes(32 * 32 * 4 * frames), frames)
    assert encoder.finish() == frames
    record.encode_recording(scratch, web, out, video)
    streams = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,nb_frames,duration", "-of", "json", out,
    ]))["streams"]
    tracks = {s["codec_type"]: s for s in streams}
    assert int(tracks["video"]["nb_frames"]) == frames, tracks
    assert abs(float(tracks["audio"]["duration"]) - 1.0) < 0.03, tracks


def check_score_span(web: Path, scratch: Path) -> None:
    log = {
        "seconds": 1.0,
        "events": [
            {"type": "musicGain", "at": 0.0, "value": 0.8},
            {"type": "music", "at": 0.0, "files": [{"file": "tone22k.wav", "gain": 1.0}]},
            {"type": "music", "at": 0.4, "files": [{"file": "tone48k.wav", "gain": 1.0}]},
        ],
    }
    samples = render_mix_f32(log, web, scratch)
    assert len(samples) == record.OUT_RATE
    for start in (0.04, 0.52, 0.79):
        assert max(samples[round(start * record.OUT_RATE):round((start + 0.05) * record.OUT_RATE)]) > 0.01


def check_layer_gain(web: Path, scratch: Path) -> None:
    write_sine_wav(web / "audio" / "layer.wav", 48000, 880.0, 0.25)
    log = {
        "seconds": 1.6,
        "events": [
            {"type": "music", "at": 0.0, "files": [
                {"file": "tone48k.wav", "gain": 0.5},
                {"file": "layer.wav", "gain": 0, "curve": [{"at": 0.25, "value": 1}]},
            ]},
            {"type": "musicGain", "at": 0.9, "value": 0},
            {"type": "se", "at": 1.25, "file": "click22k.wav", "gain": 0.8},
        ],
    }
    samples = render_mix_f32(log, web, scratch)
    assert samples == render_mix_f32(log, web, None)

    def amplitude(start, freq):
        segment = samples[round(start * record.OUT_RATE):round((start + 0.1) * record.OUT_RATE)]
        angle = 2 * math.pi * freq / record.OUT_RATE
        return abs(sum(x * math.sin(i * angle) for i, x in enumerate(segment))) * 2 / len(segment)

    assert amplitude(0.1, 880) < 0.001
    assert amplitude(0.7, 880) > 1.5 * amplitude(0.7, 440) > 0.01
    assert max(map(abs, samples[round(1.1 * record.OUT_RATE):round(1.2 * record.OUT_RATE)])) < 0.001
    assert max(samples[round(1.25 * record.OUT_RATE):round(1.27 * record.OUT_RATE)]) > 0.05


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="record-audio-test-") as td:
        web = Path(td) / "web"
        audio = web / "audio"
        audio.mkdir(parents=True)
        scratch = Path(td) / "scratch"
        scratch.mkdir()

        write_sine_wav(audio / "tone22k.wav", 22050, 440.0, 0.25)
        write_sine_wav(audio / "tone48k.wav", 48000, 440.0, 0.25)
        write_click_wav(audio / "click22k.wav", 22050)
        check_silent_tail(web, scratch)
        check_score_span(web, scratch)
        check_layer_gain(web, scratch)

        # 1) scratch_dir なし: ffmpeg フィルタグラフが実レートで asetrate を組む
        log_graph = {
            "seconds": 0.6,
            "events": [
                {"type": "se", "at": 0.0, "file": "tone22k.wav", "pitch": 1.0, "gain": 1.0},
                {"type": "se", "at": 0.1, "file": "tone22k.wav", "pitch": 1.5, "gain": 1.0},
                {"type": "se", "at": 0.2, "file": "tone48k.wav", "pitch": 1.0, "gain": 1.0},
            ],
        }
        _, graph = record.mix_inputs(log_graph, web)
        assert "asetrate=22050," in graph, f"expected asetrate=22050 in graph: {graph}"
        assert "asetrate=33075," in graph, f"expected asetrate=33075 in graph: {graph}"
        assert "asetrate=48000," in graph, f"expected asetrate=48000 in graph: {graph}"

        # 2) 22050 Hz WAV を pitch=1.0 で ffmpeg まで通し、長さと高さが 1 倍のままであること
        log_1x = {
            "seconds": 0.4,
            "events": [{"type": "se", "at": 0.0, "file": "tone22k.wav", "pitch": 1.0, "gain": 1.0}],
        }
        for mode, sc in [("ffmpeg", None), ("premix", scratch)]:
            out = render_mix_f32(log_1x, web, sc)
            tail_peak = max(abs(x) for x in out[int(0.18 * record.OUT_RATE):int(0.23 * record.OUT_RATE)])
            f = est_freq(out, 0.02, 0.12)
            assert tail_peak > 0.05, f"{mode}: 22050 Hz WAV ended too early (2x speed bug?): tail_peak={tail_peak}"
            assert abs(f - 440.0) < 25.0, f"{mode}: expected ~440 Hz, got {f:.1f} Hz"

        # 3) pitch=1.5 で 660 Hz になること
        log_15x = {
            "seconds": 0.4,
            "events": [{"type": "se", "at": 0.0, "file": "tone22k.wav", "pitch": 1.5, "gain": 1.0}],
        }
        out_15 = render_mix_f32(log_15x, web, scratch)
        f15 = est_freq(out_15, 0.02, 0.12)
        assert abs(f15 - 660.0) < 35.0, f"expected ~660 Hz at pitch=1.5, got {f15:.1f} Hz"

        # 4) 500 件の WAV SE が scratch_dir 経由で 1 本の ffmpeg 入力に収まること
        log_many = {
            "seconds": 10.0,
            "events": [
                {"type": "se", "at": k * 0.018, "file": "click22k.wav", "pitch": 1.0, "gain": 0.8}
                for k in range(500)
            ],
        }
        many_inputs, _ = record.mix_inputs(log_many, web, scratch)
        n_inputs = sum(1 for tok in many_inputs if tok == "-i")
        assert n_inputs == 1, f"expected 1 pre-mixed SE input for 500 WAV SEs, got {n_inputs}"

        # 5) 同一コマ内重複 SE が 1 コマ内で分散されること (0ms と ~16.7ms の 2 山)
        buf, rest = record.mix_wav_se(
            [
                {"type": "se", "at": 0.0, "file": "click22k.wav", "pitch": 1.0, "gain": 1.0},
                {"type": "se", "at": 0.0, "file": "click22k.wav", "pitch": 1.0, "gain": 1.0},
            ],
            audio,
            0.1,
        )
        assert not rest and buf is not None
        p0 = max(abs(x) for x in buf[0:int(0.004 * record.OUT_RATE)])
        gap = max(abs(x) for x in buf[int(0.010 * record.OUT_RATE):int(0.014 * record.OUT_RATE)])
        p1 = max(abs(x) for x in buf[int(0.016 * record.OUT_RATE):int(0.021 * record.OUT_RATE)])
        assert p0 > 0.2 and gap < 0.02 and p1 > 0.2, f"expected staggered clicks: p0={p0}, gap={gap}, p1={p1}"

        captured = json.loads(subprocess.check_output(["node", str(Path(__file__).with_name("record_curve.mjs"))]))
        loops = record.mix_loops(captured, audio, 1.4)
        assert len(loops) == round(1.4 * record.OUT_RATE)
        assert abs(est_freq(loops, 0.18, 0.42) - 440) < 12
        assert abs(est_freq(loops, 0.65, 0.83) - 660) < 12
        assert all(sample == 0 for sample in loops[round(1.22 * record.OUT_RATE):])
        assert max(abs(b - a) for a, b in zip(loops, loops[1:])) < 0.035
        assert loops == record.mix_loops(captured, audio, 1.4)
        envelope = record.music_envelope([e for e in captured if e["type"] == "musicGain"], 1.4)
        assert abs(envelope[22050] - 0.75) < 0.001 and abs(envelope[-1] - 0.18) < 0.001
        log = {"seconds": 1.4, "events": captured}
        out = render_mix_f32(log, web, scratch)
        assert len(out) == round(1.4 * record.OUT_RATE)
        assert max(out) > 0.05
        assert out == render_mix_f32(log, web, None)

    print("record_audio: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
