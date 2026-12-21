"""Check playback direction with numbered frames and deliberately different stereo channels."""

import array
import hashlib
import json
import math
import os
import subprocess
import tempfile
import unittest
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = Path(os.environ.get("JJ_CLI", ROOT / "app/engine/jingjian-cli.exe")).resolve()


class PlaybackTests(unittest.TestCase):
    @classmethod
    def run_tool(cls, *cmd, data=None, ok=True):
        proc = subprocess.run(
            cmd, cwd=cls.folder, input=data, capture_output=True, timeout=150
        )
        if ok != (proc.returncode == 0):
            raise AssertionError(
                (cmd, proc.returncode, proc.stderr.decode(errors="replace")[-800:])
            )
        return proc.stdout

    @classmethod
    def cli(cls, *args, ok=True):
        return cls.run_tool(CLI, *args, ok=ok).decode("utf-8-sig").strip()

    @classmethod
    def ffmpeg(cls, *args, data=None):
        return cls.run_tool(
            "ffmpeg", "-v", "error", "-nostdin", "-threads", "2", *args, data=data
        )

    @classmethod
    def setUpClass(cls):
        (ROOT / "build").mkdir(exist_ok=True)
        cls.tmp = tempfile.TemporaryDirectory(prefix="playback-", dir=ROOT / "build")
        cls.folder = Path(cls.tmp.name)
        # Eight vertical bit stripes encode the frame number. One trim crosses a 120-frame window.
        frames = bytearray()
        for i in range(192):
            row = b"".join(bytes([215 if i & (1 << b) else 35]) * 16 for b in range(8))
            frames.extend(row * 72)
        pcm = array.array("h")
        for i in range(8 * 48000):
            t = i / 48000
            pcm.append(round(10000 * math.sin(2 * math.pi * (310 * t + 40 * t * t))))
            pcm.append(round(6000 * math.cos(2 * math.pi * (860 * t - 28 * t * t))))
        with wave.open(str(cls.folder / "sound.wav"), "wb") as f:
            f.setparams((2, 2, 48000, 0, "NONE", "NONE"))
            f.writeframes(pcm.tobytes())
        cls.ffmpeg(
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "-s",
            "128x72",
            "-r",
            "24",
            "-i",
            "pipe:0",
            "-i",
            "sound.wav",
            "-c:v",
            "libx264",
            "-g",
            "48",
            "-threads",
            "2",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "256k",
            "numbered.mp4",
            data=frames,
        )
        cls.cli("init", "blank.jjp", "numbered.mp4", "sound.wav")
        cls.initial = json.loads(cls.cli("brief", "blank.jjp"))
        cls.movie = next(
            a["assetId"] for a in cls.initial["assets"] if not a["audioOnly"]
        )
        cls.sound = next(a["assetId"] for a in cls.initial["assets"] if a["audioOnly"])
        cls.hashes = cls.fingerprint()

    @classmethod
    def fingerprint(cls):
        return [
            hashlib.sha256((cls.folder / s).read_bytes()).digest()
            for s in ("blank.jjp", "numbered.mp4", "sound.wav")
        ]

    @classmethod
    def tearDownClass(cls):
        try:
            if cls.hashes != cls.fingerprint():
                raise AssertionError("The input project or media changed")
        finally:
            cls.tmp.cleanup()

    def plan(self, name, **fields):
        (self.folder / (name + ".json")).write_text(
            json.dumps({**self.initial["response"], **fields}), encoding="utf-8"
        )
        self.cli("apply", "blank.jjp", name + ".jjp", "--plan", name + ".json")
        return json.loads(self.cli("brief", name + ".jjp"))

    def shot(self, **fields):
        return {"assetId": self.movie, "edit": fields}

    def render_ids(self, name, rate=24):
        self.cli("render", name + ".jjp", name + ".mp4", "--fps", str(rate))
        raw = self.ffmpeg(
            "-i", name + ".mp4", "-an", "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"
        )
        size = 128 * 72
        self.assertEqual(len(raw) % size, 0)
        return [
            sum(1 << b for b in range(8) if raw[i + 36 * 128 + 8 + 16 * b] > 125)
            for i in range(0, len(raw), size)
        ]

    def samples(self, name):
        self.cli("audio", name + ".jjp", name + ".wav")
        raw = self.ffmpeg(
            "-i", name + ".wav", "-f", "s16le", "-ac", "2", "-ar", "48000", "pipe:1"
        )
        return array.array("h", raw)

    def test_slow_reverse_and_boundaries(self):
        info = self.plan(
            "slow",
            shots=[
                self.shot(start=0, end=0.25),
                self.shot(start=0.25, end=6.75, reverse=True, speed=0.5),
                self.shot(start=7, end=7.25),
                self.shot(start=7.25, end=8, speed=0.25, reverse=True),
            ],
        )
        self.assertEqual(info["duration"], 16.5)
        self.assertEqual(info["versionPolicy"]["original"], "V01")
        self.assertEqual(info["version"], "V02")
        self.assertTrue(info["clips"][1]["state"]["edit"]["reverse"])
        self.assertEqual([s["at"] for s in info["clips"]], [0, 0.25, 13.25, 13.5])
        self.assertEqual(
            self.render_ids("slow"),
            list(range(6))
            + [x for x in range(161, 5, -1) for _ in range(2)]
            + list(range(168, 174))
            + [x for x in range(191, 173, -1) for _ in range(4)],
        )

    def test_rate_conversion_and_single_frame(self):
        self.plan(
            "cadence",
            shots=[
                self.shot(start=1, end=3, reverse=True, speed=0.75),
                self.shot(start=0, end=1 / 24, reverse=True),
                self.shot(start=3, end=4, speed=2, reverse=True),
            ],
        )
        self.assertEqual(
            self.render_ids("cadence"),
            [71 - int(i * 0.75) for i in range(64)] + [0] + list(range(95, 71, -2)),
        )
        self.plan("retime", shots=[self.shot(start=1, end=3, reverse=True)])
        self.assertEqual(
            self.render_ids("retime", 30), [71 - i * 24 // 30 for i in range(60)]
        )

    def test_fractional_rates_and_millisecond_timestamps(self):
        # Rounded-up timestamps used to repeat a frame on NTSC footage and MKV.
        for rate, ext in (("30000/1001", "mp4"), ("24", "mkv")):
            with self.subTest(rate=rate):
                name = "timebase-" + ext
                movie = name + "-in." + ext
                self.ffmpeg(
                    "-r",
                    rate,
                    "-i",
                    "numbered.mp4",
                    "-an",
                    "-c:v",
                    "libx264",
                    "-threads",
                    "2",
                    "-r",
                    rate,
                    movie,
                )
                self.cli("init", name + "-in.jjp", movie)
                brief = json.loads(self.cli("brief", name + "-in.jjp"))
                source = brief["assets"][0]
                fps = source["fps"]
                self.assertAlmostEqual(
                    fps, 24 if ext == "mkv" else 30000 / 1001, places=4
                )
                edit = dict(start=5 / fps, end=185 / fps, speed=0.5, reverse=True)
                row = {
                    **brief["response"],
                    "shots": [
                        dict(assetId=source["assetId"], edit=edit),
                        dict(assetId=source["assetId"], edit={**edit, "reverse": False}),
                    ],
                }
                (self.folder / (name + ".json")).write_text(
                    json.dumps(row), encoding="utf-8"
                )
                self.cli(
                    "apply", name + "-in.jjp", name + ".jjp", "--plan", name + ".json"
                )
                self.assertEqual(
                    self.render_ids(name, "source"),
                    [x for x in range(184, 4, -1) for _ in range(2)]
                    + [x for x in range(5, 185) for _ in range(2)],
                )

    def test_linked_audio_and_partial_independent_mix(self):
        self.plan("normal", shots=[self.shot(start=0.25, end=1.75)])
        self.plan("back", shots=[self.shot(start=0.25, end=1.75, reverse=True)])
        f = self.samples("normal")
        b = self.samples("back")
        self.assertEqual(len(f), 2 * 72000)
        self.assertEqual(len(b), len(f))
        for ch in [0, 1]:
            self.assertLess(
                sum(abs(x - y) for x, y in zip(f[ch::2][::-1], b[ch::2])) / 72000, 3
            )
        # Only the last 1s of the 3s sound should be heard in reverse, after 0.5s of silence.
        p = self.plan(
            "part",
            shots=[{**self.shot(start=0, end=1.5, reverse=True), "linked": False}],
            audio=[
                {
                    "assetId": self.sound,
                    "start": 1,
                    "end": 4,
                    "at": 0.5,
                    "reverse": True,
                }
            ],
        )
        self.assertTrue(p["audio"][0]["reverse"])
        cut = self.samples("part")
        self.assertEqual(len(cut), 144000)
        self.assertLess(max(abs(x) for x in cut[:47500]), 3)
        with wave.open(str(self.folder / "sound.wav")) as stream:
            stream.setpos(3 * 48000)
            original = array.array("h", stream.readframes(48000))
        for ch in [0, 1]:
            self.assertLess(
                sum(
                    abs(x - y)
                    for x, y in zip(original[ch::2][::-1], cut[48000 + ch :: 2])
                )
                / 48000,
                3,
            )

    def test_assistant_guards(self):
        for edit in [
            {"reverse": "true"},
            {"reverse": 1},
            {"speed": -0.5},
            {"speed": 0.1},
            {"speed": 4.1},
        ]:
            row = {**self.initial["response"], "shots": [self.shot(**edit)]}
            (self.folder / "bad.json").write_text(json.dumps(row), encoding="utf-8")
            self.cli("check", "blank.jjp", "--plan", "bad.json", ok=False)
        info = self.plan(
            "guarded",
            shots=[self.shot(start=1, end=3, speed=0.5, reverse=True)],
            audio=[{"assetId": self.sound, "reverse": True, "end": 4}],
        )
        path = self.folder / "guarded.jjp"
        doc = json.loads(path.read_text(encoding="utf-8-sig"))
        doc["markers"] = [
            {"clipId": doc["clips"][0]["id"], "time": 2.5, "text": "hold"}
        ]
        doc["clips"][0]["manual"] = ["edit.reverse", "edit.speed"]
        doc["sounds"][0]["manual"] = ["reverse"]
        target = self.folder / "protected.jjp"
        target.write_text(json.dumps(doc), encoding="utf-8")
        fresh = json.loads(self.cli("brief", target.name))
        self.assertAlmostEqual(fresh["markers"][0]["timelineTime"], 22 / 24, places=6)
        update = {
            **fresh["response"],
            "changes": [
                {
                    "clipId": info["clips"][0]["clipId"],
                    "edit": {"reverse": False, "speed": 1},
                    "grade": {"contrast": 5},
                }
            ],
            "audio": [{"soundId": fresh["audio"][0]["soundId"], "reverse": False}],
        }
        (self.folder / "manual.json").write_text(json.dumps(update), encoding="utf-8")
        result = json.loads(
            self.cli("apply", target.name, "kept.jjp", "--plan", "manual.json")
        )
        self.assertEqual(len(result["summary"]["skipped"]), 3)
        saved = json.loads(self.cli("brief", "kept.jjp"))
        self.assertEqual(saved["clips"][0]["state"]["edit"]["speed"], 0.5)
        self.assertTrue(saved["clips"][0]["state"]["edit"]["reverse"])
        self.assertTrue(saved["audio"][0]["reverse"])
        self.assertEqual(saved["version"], "V03")
        self.assertEqual(saved["versionPolicy"]["original"], "V01")
        self.assertEqual(saved["clips"][0]["state"]["grade"]["contrast"], 5)
        # A direction-only change must invalidate a stale assistant response.
        for key in ["video", "audio"]:
            altered = json.loads(path.read_text(encoding="utf-8-sig"))
            if key == "video":
                altered["state"]["edit"]["reverse"] = False
                altered["clips"][0]["state"]["edit"]["reverse"] = False
            else:
                altered["sounds"][0]["reverse"] = False
            target.write_text(json.dumps(altered), encoding="utf-8")
            self.assertNotEqual(
                info["base"], json.loads(self.cli("brief", target.name))["base"]
            )


if __name__ == "__main__":
    unittest.main(verbosity=2)
