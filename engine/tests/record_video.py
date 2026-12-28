#!/usr/bin/env python3
import json
import os
import subprocess
import sys
import tempfile
from http.client import HTTPConnection
from pathlib import Path
from unittest import mock
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import record
import video


def check_log(folder):
    output = folder / "out.mp4"
    target = folder / "logs" / "audio.json"
    data = json.dumps({"seconds": 1.0, "events": [{"type": "musicGain", "at": 0, "value": 0.5}]}).encode()

    def send_frames(url, size, profile, backend):
        conn = HTTPConnection(urlsplit(url).netloc, timeout=15)
        try:
            for path, body in [
                (f"/frames?name=clip&n=0&w=64&h=64&count={record.FPS}", bytes(64 * 64 * 4 * record.FPS)),
                ("/audio?name=clip", data),
                ("/done?name=clip", b""),
            ]:
                conn.request("POST", path, body)
                response = conn.getresponse()
                response.read()
                assert response.status == 204, response.status
            return True
        finally:
            conn.close()

    args = ["video.py", str(folder), "1", "", str(output), "64x64"]
    with (
        mock.patch.object(video, "run_chrome_once", send_frames),
        mock.patch.object(sys, "argv", args),
        mock.patch.dict(os.environ, VIDEO_AUDIO_LOG=str(target)),
    ):
        video.main()
    assert target.read_bytes() == data
    assert output.stat().st_size > 0 and not video.Handler.frames_root.exists()


def main() -> int:
    with mock.patch.object(record.sys, "platform", "darwin"):
        args = record.video_encoder_args()
        assert args == ["-c:v", "h264_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"], args
    with mock.patch.object(record.sys, "platform", "linux"):
        args = record.video_encoder_args()
        assert args == ["-c:v", "libx264", "-pix_fmt", "yuv420p"], args

    with tempfile.TemporaryDirectory(prefix="record-video-test-") as td:
        check_log(Path(td))
        out = Path(td) / "stream.mp4"
        enc = record._StreamEncoder(out, 64, 64)
        frame = b"\x20\x60\xa0\xff" * (64 * 64)
        enc.write(frame * 4, 4)
        assert enc.finish() == 4
        assert out.is_file() and out.stat().st_size > 0
        folder = Path(td)
        copy = folder / "copy.mp4"
        encoded = out.read_bytes()
        record.encode_recording(folder, folder, copy, out)
        assert copy.read_bytes() == encoded
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(copy), "-start_number", "0", str(folder / "%05d.png")], check=True)
        record.encode_recording(folder, folder, out, None)
        count = subprocess.check_output([
            "ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=nb_frames", "-of", "csv=p=0", out,
        ])
        assert int(count) == 4

    print("record_video: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
