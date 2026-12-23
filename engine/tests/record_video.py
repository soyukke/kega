#!/usr/bin/env python3
import sys
import tempfile
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import record


def main() -> int:
    with mock.patch.object(record.sys, "platform", "darwin"):
        args = record.video_encoder_args()
        assert args == ["-c:v", "h264_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"], args
    with mock.patch.object(record.sys, "platform", "linux"):
        args = record.video_encoder_args()
        assert args == ["-c:v", "libx264", "-pix_fmt", "yuv420p"], args

    with tempfile.TemporaryDirectory(prefix="record-video-test-") as td:
        out = Path(td) / "out.mp4"
        enc = record._StreamEncoder(out, 64, 64)
        frame = b"\x20\x60\xa0\xff" * (64 * 64)
        enc.write(frame * 4, 4)
        assert enc.finish() == 4
        assert out.is_file() and out.stat().st_size > 0

    print("record_video: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
