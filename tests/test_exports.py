"""Exercise every CPU export preset and probe the actual file using FFmpeg."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
CLI = Path(os.environ.get("JJ_CLI", ROOT / "app/engine/jingjian-cli.exe")).resolve()


class Exports(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        (ROOT / "build").mkdir(exist_ok=True)
        cls.work = tempfile.TemporaryDirectory(prefix="exports-", dir=ROOT / "build")
        cls.folder = Path(cls.work.name)
        subprocess.run(
            [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=s=320x180:r=24:d=1.5",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=360:sample_rate=48000:d=1.5",
                "-vf",
                "format=yuv420p",
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-c:a",
                "aac",
                "test.mp4",
            ],
            check=True,
            cwd=cls.folder,
            timeout=60,
        )
        cls.execute("new", "test.mp4", "demo.jjp")
        cls.formats = json.loads(cls.execute("formats"))
        cls.raw = cls.original_digest()

    @classmethod
    def original_digest(cls):
        return [
            hashlib.sha256((cls.folder / name).read_bytes()).hexdigest()
            for name in ["test.mp4", "demo.jjp"]
        ]

    @classmethod
    def tearDownClass(cls):
        cls.work.cleanup()

    @classmethod
    def execute(cls, *args, ok=True):
        result = subprocess.run(
            [str(CLI), *args], cwd=cls.folder, capture_output=True, timeout=120
        )
        if ok != (result.returncode == 0):
            raise AssertionError(
                (
                    args,
                    result.returncode,
                    result.stderr.decode("utf8", "replace")[-800:],
                )
            )
        return result.stdout.decode("utf-8-sig")

    def probe(self, name):
        data = subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_streams",
                "-show_format",
                "-of",
                "json",
                name,
            ],
            cwd=self.folder,
            timeout=60,
        )
        info = json.loads(data)
        self.assertAlmostEqual(float(info["format"]["duration"]), 1.5, delta=0.08)
        return info["streams"], info["format"]

    def test_video(self):
        tested = set()
        for cfg in self.formats:
            if cfg["audio"] or cfg["id"] == "nvenc":
                continue
            with self.subTest(preset=cfg["id"]):
                name = "out-" + cfg["id"] + cfg["ext"]
                extra = (
                    ["--codec", cfg["codec"]]
                    if cfg["id"] in ("mov", "hevc", "prores4444")
                    else []
                )
                self.execute("render", "demo.jjp", name, *extra)
                streams, meta = self.probe(name)
                self.assertEqual(len(streams), 2)
                video, audio = streams
                pro = cfg["codec"].startswith("prores")
                web = cfg["id"] == "webm"
                self.assertEqual(video["codec_name"], "prores" if pro else cfg["codec"])
                self.assertEqual((video["width"], video["height"]), (320, 180))
                self.assertEqual(
                    audio["codec_name"],
                    "pcm_s24le" if pro else "opus" if web else "aac",
                )
                if cfg["id"] == "m4v":
                    self.assertIn("mp4", meta["format_name"])
                    self.assertEqual(meta["tags"]["major_brand"].strip(), "M4V")
                if cfg["id"] == "hevc":
                    self.assertEqual(video["codec_tag_string"], "hvc1")
                if cfg["id"] == "prores4444":
                    self.assertIn("444", video["profile"])
                tested.add(cfg["id"])
        self.assertTrue(
            {"m4v", "mov", "mp4", "mkv", "webm", "hevc", "prores", "prores4444"}
            <= tested
        )
        self.assertEqual(self.original_digest(), self.raw)

    def test_audio(self):
        tested = set()
        for cfg in self.formats:
            if not cfg["audio"]:
                continue
            with self.subTest(preset=cfg["id"]):
                name = "mix" + cfg["ext"]
                self.execute("audio", "demo.jjp", name)
                streams, _ = self.probe(name)
                self.assertEqual(len(streams), 1)
                audio = streams[0]
                self.assertEqual(audio["codec_type"], "audio")
                self.assertEqual(audio["codec_name"], cfg["codec"])
                self.assertEqual(
                    (audio["channels"], audio["sample_rate"]), (2, "48000")
                )
                if cfg["id"] in {"flac", "wav", "aiff"}:
                    self.assertEqual(int(audio["bits_per_raw_sample"]), 24)
                decoded = subprocess.check_output(
                    [
                        "ffmpeg",
                        "-v",
                        "error",
                        "-i",
                        name,
                        "-ac",
                        "1",
                        "-f",
                        "s16le",
                        "-",
                    ],
                    cwd=self.folder,
                    timeout=60,
                )
                self.assertTrue(any(decoded))
                self.assertAlmostEqual(len(decoded) / 96000, 1.5, delta=0.055)
                tested.add(cfg["id"])
        self.assertTrue({"wav", "mp3", "m4a", "flac", "opus", "aiff"} <= tested)
        self.assertEqual(self.original_digest(), self.raw)

    def test_mute_and_guardrails(self):
        self.execute("render", "demo.jjp", "silent.m4v", "--mute")
        self.assertEqual(len(self.probe("silent.m4v")[0]), 1)
        self.execute("render", "demo.jjp", "bad.m4v", "--codec", "prores", ok=False)
        self.execute("render", "demo.jjp", "bad.mp4", "--codec", "wrong", ok=False)
        self.execute("audio", "demo.jjp", "bad.mp4", ok=False)
        self.execute("audio", "demo.jjp", "bad.wav", "--mute", ok=False)
        self.execute("render", "demo.jjp", "test.mp4", "--force", ok=False)
        self.assertFalse(list(self.folder.glob("bad.*")))
        self.assertFalse(list(self.folder.glob(".jj-*")))
        self.assertEqual(self.original_digest(), self.raw)


if __name__ == "__main__":
    unittest.main(verbosity=2)
