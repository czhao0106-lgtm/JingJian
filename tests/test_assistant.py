"""Integration tests against the packaged CLI. Requires Python 3.9+ and FFmpeg on PATH."""

import copy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
CLI = Path(os.environ.get("JJ_CLI", ROOT / "app/engine/jingjian-cli.exe")).resolve()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class AssistantTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        assert CLI.is_file(), "Build the CLI first or set JJ_CLI"
        (ROOT / "build").mkdir(exist_ok=True)
        cls.temp = tempfile.TemporaryDirectory(prefix="assistant-", dir=ROOT / "build")
        cls.dir = Path(cls.temp.name)
        cls.ffmpeg(
            "-f",
            "lavfi",
            "-i",
            "color=c=0x777777:s=320x180:r=25:d=4",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=470:duration=4",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-threads",
            "2",
            "-c:a",
            "aac",
            "video.mp4",
        )
        cls.ffmpeg("-f", "lavfi", "-i", "sine=frequency=650:duration=3", "声音.wav")
        cls.inputs = [cls.dir / f for f in ("video.mp4", "声音.wav")]
        cls.run_cli("init", "blank.jjp", "video.mp4", "声音.wav")
        cls.inputs.append(cls.dir / "blank.jjp")
        cls.brief = cls.command("brief", "blank.jjp")
        cls.plan = dict(
            cls.brief["response"],
            note="第一轮",
            stage="粗剪",
            progress=35,
            shots=[
                dict(
                    assetId=cls.brief["assets"][0]["assetId"],
                    edit=dict(start=0.25, end=1.25),
                ),
                dict(
                    assetId=cls.brief["assets"][0]["assetId"],
                    edit=dict(start=1.5, end=3.5),
                    linked=False,
                ),
            ],
            audio=[
                dict(
                    assetId=cls.brief["assets"][1]["assetId"],
                    at=0.25,
                    volume=35,
                    fadeOut=0.2,
                )
            ],
        )
        cls.write("first.json", cls.plan)
        cls.command("apply", "blank.jjp", "first.jjp", "--plan", "first.json")
        cls.inputs.append(cls.dir / "first.jjp")
        cls.hashes = list(map(digest, cls.inputs))

    @classmethod
    def tearDownClass(cls):
        try:
            if list(map(digest, cls.inputs)) != cls.hashes:
                raise AssertionError("An input file changed")
        finally:
            cls.temp.cleanup()

    @classmethod
    def ffmpeg(cls, *args):
        return subprocess.check_output(
            ["ffmpeg", "-nostdin", "-v", "error", *args], cwd=cls.dir, timeout=90
        )

    @classmethod
    def run_cli(cls, *args, ok=True):
        result = subprocess.run(
            [str(CLI), *args],
            cwd=cls.dir,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=150,
            encoding="utf-8",
            errors="replace",
        )
        if ok != (result.returncode == 0):
            raise AssertionError(
                (args, result.returncode, result.stdout[:220], result.stderr[-350:])
            )
        return result.stdout.lstrip("\ufeff") if ok else result.stderr

    @classmethod
    def command(cls, *args):
        return json.loads(cls.run_cli(*args))

    @classmethod
    def write(cls, name, data):
        (cls.dir / name).write_text(
            json.dumps(data, ensure_ascii=False), encoding="utf8"
        )

    @classmethod
    def read(cls, name):
        return json.loads((cls.dir / name).read_text(encoding="utf-8-sig"))

    def test_01_first_cut_and_stage(self):
        self.assertTrue(self.command("doctor")["ready"])
        self.assertIn("versionPolicy", self.run_cli("guide"))
        self.assertEqual(
            self.command("schema")["properties"]["format"]["const"], "jingjian/plan-1"
        )
        self.assertEqual(self.run_cli("--version").strip(), "2.1.0")
        self.assertNotIn("localPath", self.brief["assets"][0])
        local = self.command(
            "brief",
            "blank.jjp",
            "--local",
            "--assets",
            self.brief["assets"][0]["assetId"],
        )
        actual = local["assets"][0]["localPath"]
        if os.name == "posix" and actual.startswith("Z:\\"):
            actual = actual[2:].replace("\\", "/")
        self.assertEqual(Path(actual), self.inputs[0])
        self.assertEqual(len(local["assets"]), 1)
        self.run_cli("pack", "blank.jjp", "forbidden.zip", "--local", ok=False)
        self.assertEqual(self.brief["versionPolicy"]["limit"], 8)
        self.assertTrue(self.brief["versionPolicy"]["keepOriginal"])
        self.assertFalse(self.brief["versionPolicy"]["deleteFiles"])
        result = self.command("check", "blank.jjp", "--plan", "first.json")
        self.assertEqual(result["count"], 2)
        self.assertAlmostEqual(result["duration"], 3)
        self.assertEqual(result["summary"]["audio"], 1)
        self.assertEqual(self.read("first.jjp")["version"], "V02")
        self.assertTrue(self.read("first.jjp")["assistantCopy"])
        self.assertEqual(
            self.read("first.jjp")["versions"][0]["originalBin"],
            self.read("blank.jjp")["bin"],
        )
        for n in (35, 75):
            self.write("notify.json", dict(self.plan, progress=n))
            self.command("stage", "blank.jjp", "--plan", "notify.json")
            self.assertEqual(self.read("blank.jjp.ai.json")["progress"], n)
        self.run_cli(
            "apply", "blank.jjp", "blank.jjp", "--plan", "first.json", ok=False
        )
        self.run_cli(
            "apply", "blank.jjp", "first.jjp", "--plan", "first.json", ok=False
        )
        self.run_cli("init", "blank.jjp", "video.mp4", ok=False)
        self.run_cli("check", "first.jjp", "--plan", "first.json", ok=False)
        self.run_cli(
            "check", "blank.jjp", "--plan", "first.json", "--only", "color", ok=False
        )
        self.run_cli("init", "invalid.jjp", "video.mp4", "--keep", "4", ok=False)

    def test_02_keep_original(self):
        for cap in (5, 8, 10):
            item = self.read("blank.jjp")
            item["versionLimit"] = cap
            source = f"v-{cap}-1.jjp"
            self.write(source, item)
            for i in range(2, cap + 4):
                response = self.command("brief", source)["response"]
                if i == 2:
                    plan = self.plan
                else:
                    plan = dict(response, look={"temperature": i})
                self.write("loop.json", plan)
                out = f"v-{cap}-{i}.jjp"
                self.command("apply", source, out, "--plan", "loop.json")
                saved = self.read(out)
                versions = saved["versions"]
                self.assertEqual(len(versions) + 1, min(cap, i))
                self.assertEqual(saved["version"], f"V{i:02}")
                self.assertEqual(sum(v["original"] for v in versions), 1)
                self.assertTrue(versions[0]["original"] and versions[0]["empty"])
                self.assertEqual(versions[0]["version"], "V01")
                self.assertEqual(
                    [v["version"] for v in versions[1:]],
                    [f"V{k:02}" for k in range(max(2, i - cap + 2), i)],
                )
                self.assertLessEqual(len(saved["history"]), cap)
                source = out
        # Older archives lacking a flag keep their earliest available version.
        legacy = self.read(source)
        legacy.pop("versionLimit")
        for step in legacy["versions"]:
            step.pop("original")
        self.write("legacy.jjp", legacy)
        result = self.command("brief", "legacy.jjp")
        self.assertEqual(result["versionPolicy"]["used"], 8)
        self.assertEqual(result["versionPolicy"]["original"], "V01")
        self.assertEqual(len(self.read("legacy.jjp")["versions"]), 9)

    def test_03_protection(self):
        project = self.read("first.jjp")
        first, second = project["clips"]
        first["manual"] = ["grade.temperature", "edit.first.zoom", "regions"]
        first["state"]["grade"]["temperature"] = 24
        project["state"] = first["state"]
        second["lockEdit"] = second["lockGrade"] = True
        second["pinnedLook"] = {"exposure": -0.2}
        project["sounds"][0]["manual"] = ["volume"]
        project["manualLook"] = ["saturation"]
        self.write("protected.jjp", project)
        context = self.command("brief", "protected.jjp")
        answer = dict(
            context["response"],
            changes=[
                dict(
                    clipId=first["id"],
                    grade=dict(temperature=-50, contrast=10),
                    edit=dict(first=dict(zoom=120), volume=70),
                ),
                dict(clipId=second["id"], grade=dict(exposure=2), edit=dict(speed=2)),
            ],
            look=dict(saturation=60, temperature=-10),
            audio=[dict(soundId=project["sounds"][0]["id"], volume=2, at=0.33)],
        )
        self.write("safe.json", answer)
        for mode in ("all", "color", "edit"):
            dest = mode + ".jjp"
            result = self.command(
                "apply", "protected.jjp", dest, "--plan", "safe.json", "--only", mode
            )
            self.assertGreaterEqual(len(result["summary"]["skipped"]), 2)
            saved = self.read(dest)
            a, b = saved["clips"]
            self.assertEqual(a["state"]["grade"]["temperature"], 24)
            self.assertEqual(a["state"]["edit"]["first"]["zoom"], 100)
            self.assertEqual(
                a["state"]["grade"]["contrast"], 0 if mode == "edit" else 10
            )
            self.assertEqual(
                a["state"]["edit"]["volume"], 100 if mode == "color" else 70
            )
            self.assertEqual(b["state"]["grade"]["exposure"], 0)
            self.assertEqual(b["state"]["edit"]["speed"], 1)
            self.assertEqual(b["pinnedLook"]["exposure"], -0.2)
            self.assertEqual(saved["sounds"][0]["volume"], 35)
            if mode != "edit":
                self.assertEqual(saved["look"]["saturation"], 0)
                self.assertEqual(saved["look"]["temperature"], -10)
        for options in (
            dict(changes=[dict(clipId=first["id"], edit=dict(start=0.5))]),
            dict(order=[second["id"], first["id"]]),
        ):
            self.write("move.json", dict(context["response"], **options))
            self.run_cli("check", "protected.jjp", "--plan", "move.json", ok=False)
        self.write("legacy-patch.json", {"grade": {"temperature": -80}})
        self.run_cli(
            "revise",
            "protected.jjp",
            "must-not-exist.jjp",
            "--patch",
            "legacy-patch.json",
            ok=False,
        )
        self.assertFalse((self.dir / "must-not-exist.jjp").exists())

    def test_04_reject_invalid_input(self):
        bad = [
            {"base": "outdated"},
            {"projectId": "wrong"},
            {"versionLimit": 55},
            {"versions": []},
            {"shots": [{"assetId": "missing"}]},
            {"progress": 109},
            {"stage": 8},
            {"shots": [dict(self.plan["shots"][0], source="not-in-bin.mp4")]},
            {"shots": [dict(self.plan["shots"][0], edit=dict(end=7))]},
            {"order": ["missing"]},
            {"shots": [self.plan["shots"][0]] * 201},
            {"look": {"exposure": 100}},
            {"look": {"exposure": "1"}},
            {"look": {"unknown": 0}},
            {"look": {"lut": "path.cube"}},
            {"look": {"hsl": [0]}},
            {"look": {"temperature": None}},
            {"audio": [dict(self.plan["audio"][0], at=10)]},
        ]
        for wrong in bad:
            self.write("bad.json", dict(self.plan, **wrong))
            self.run_cli(
                "apply", "blank.jjp", "bad.jjp", "--plan", "bad.json", ok=False
            )
            self.assertFalse((self.dir / "bad.jjp").exists())
        (self.dir / "over.json").write_bytes(b" " * (4 * 1024 * 1024 + 1))
        self.run_cli("check", "blank.jjp", "--plan", "over.json", ok=False)

    def test_05_package_and_times(self):
        item = self.read("first.jjp")
        item["bin"][0].update(start=0.5, end=3.5)
        b = item["clips"][1]
        b["state"]["edit"]["speed"] = 2
        item["markers"] = [
            dict(clipId=b["id"], text="高光", time=2.5, done=False),
            dict(clipId=b["id"], text="旧", time=2, done=True),
        ]
        self.write("selection.jjp", item)
        (self.dir / "script.txt").write_text("保留环境声", encoding="utf8")
        selected = item["bin"][0]["id"]
        self.command(
            "pack",
            "selection.jjp",
            "bundle.zip",
            "--script",
            "script.txt",
            "--assets",
            selected,
            "--proxies",
        )
        self.command("pack", "selection.jjp", "light.zip")
        self.run_cli("pack", "selection.jjp", "light.zip", ok=False)
        with ZipFile(self.dir / "bundle.zip") as z:
            self.assertIsNone(z.testzip())
            self.assertEqual(
                set(z.namelist()),
                {
                    "GUIDE.md",
                    "brief.json",
                    "plan-v1.schema.json",
                    "media/001.mp4",
                    "media/001-1.jpg",
                    "media/001-2.jpg",
                    "media/001-3.jpg",
                },
            )
            data = json.loads(z.read("brief.json"))
            self.assertNotIn(str(self.dir), json.dumps(data, ensure_ascii=False))
            self.assertNotIn('"source":', json.dumps(data))
            self.assertEqual(len(data["assets"]), 1)
            self.assertEqual(len(data["clips"]), 2)
            self.assertEqual(data["assets"][0]["proxyStart"], 0.5)
            self.assertEqual(data["script"], "保留环境声")
            self.assertEqual(len(data["markers"]), 1)
            self.assertEqual(data["markers"][0]["timelineTime"], 1.5)
            self.assertEqual(data["markers"][0]["sourceTime"], 2.5)
            self.assertIn("versionPolicy", data)
            self.assertIn("versionPolicy", z.read("GUIDE.md").decode("utf8"))
            proxy = z.read("media/001.mp4")
            self.assertNotEqual(proxy, self.inputs[0].read_bytes())
            (self.dir / "proxy.mp4").write_bytes(proxy)
        fmt = json.loads(
            subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_streams",
                    "-show_format",
                    "-of",
                    "json",
                    "proxy.mp4",
                ],
                cwd=self.dir,
            )
        )
        self.assertAlmostEqual(float(fmt["format"]["duration"]), 3, delta=0.12)
        self.assertEqual([a["codec_name"] for a in fmt["streams"]], ["h264", "aac"])
        with ZipFile(self.dir / "light.zip") as z:
            self.assertFalse(
                any(name.endswith((".mp4", ".wav", ".m4a")) for name in z.namelist())
            )

    def test_06_look_affects_pixels(self):
        original = self.read("first.jjp")
        original["clips"][1]["lockGrade"] = True
        self.write("pin.jjp", original)
        brief = self.command("brief", "pin.jjp")
        self.write(
            "bright.json",
            dict(brief["response"], look=dict(exposure=1.1, intensity=100)),
        )
        self.command("apply", "pin.jjp", "bright.jjp", "--plan", "bright.json")
        self.run_cli("render", "bright.jjp", "bright.mp4", "--fps", "25")
        raw = self.ffmpeg(
            "-i",
            "bright.mp4",
            "-an",
            "-pix_fmt",
            "gray",
            "-f",
            "rawvideo",
            "-threads",
            "1",
            "-",
        )
        size = 320 * 180
        self.assertEqual(len(raw), 75 * size)
        live = raw[12 * size + size // 2]
        held = raw[50 * size + size // 2]
        self.assertGreater(live, held + 25)
        self.assertAlmostEqual(held, 119, delta=6)
        self.run_cli("still", "bright.jjp", "bright.png", "--time", ".6")
        still = self.ffmpeg(
            "-i",
            "bright.png",
            "-pix_fmt",
            "gray",
            "-f",
            "rawvideo",
            "-threads",
            "1",
            "-",
        )
        self.assertAlmostEqual(still[len(still) // 2], live, delta=6)

    def test_07_limits_and_large_batch(self):
        blank = self.read("blank.jjp")
        blank["bin"] = [dict(source=f"missing-{i}.mp4") for i in range(501)]
        self.write("oversize.jjp", blank)
        self.assertIn("500", self.run_cli("brief", "oversize.jjp", ok=False))
        sample = self.read("first.jjp")
        sample["bin"] += blank["bin"][:498]
        self.write("full.jjp", sample)
        result = self.command("brief", "full.jjp", "--assets", sample["bin"][0]["id"])
        self.assertEqual(len(result["assets"]), 1)
        fixture = self.read("first.jjp")
        shot, sound = fixture["clips"][0], fixture["sounds"][0]
        points = [[0.1, 0.2], [0.4, 0.2], [0.4, 0.8], [0.1, 0.8]]
        shot["state"]["regions"] = [
            dict(
                kind="rect",
                points=points,
                grade={"exposure": 0.35},
                keys=[dict(time=t, points=points) for t in (0.25, 1)],
            )
        ]
        fixture["clips"] = [
            dict(copy.deepcopy(shot), id=f"shot{i}") for i in range(200)
        ]
        fixture["sounds"] = [
            dict(copy.deepcopy(sound), id=f"audio{i}") for i in range(200)
        ]
        fixture.update(state=shot["state"], history=[], versions=[])
        self.write("large.jjp", fixture)
        self.write(
            "batch.json",
            {
                "steps": [
                    {"active": i, "grade": {"highlights": -12}} for i in range(200)
                ]
            },
        )
        self.run_cli("revise", "large.jjp", "processed.jjp", "--patch", "batch.json")
        output = self.read("processed.jjp")
        self.assertEqual(len(output["history"]), 1)
        self.assertEqual(len(output["history"][0]["details"]), 200)
        self.assertEqual(len(output["versions"]), 1)
        self.assertTrue(output["versions"][0]["original"])
        self.assertTrue(
            all(a["state"]["grade"]["highlights"] == -12 for a in output["clips"])
        )
        weight = (self.dir / "processed.jjp").stat().st_size
        print(f"200 shots + 200 sounds + 200 steps, saved {weight:,} bytes")
        self.assertLess(weight, 5 * 1024 * 1024)
        self.assertEqual(len(self.command("brief", "processed.jjp")["clips"]), 200)

    def test_08_bulk_read_order_and_progress(self):
        names = [f"part-{i:02d}.mp4" for i in (7, 1, 8, 2, 5, 6, 3, 4)]
        sample = (self.dir / "video.mp4").read_bytes()
        for name in names:
            (self.dir / name).write_bytes(sample)
        result = subprocess.run(
            [str(CLI), "init", "ordered.jjp", *names],
            cwd=self.dir,
            capture_output=True,
            timeout=120,
            check=True,
        )
        self.assertEqual(json.loads(result.stdout)["assets"], len(names))
        self.assertIn(b"0 / 8", result.stderr)
        self.assertIn(b"8 / 8", result.stderr)
        self.assertEqual(
            [item["sourceName"] for item in self.read("ordered.jjp")["bin"]], names
        )
        (self.dir / "unreadable.mp4").write_bytes(b"not a movie")
        self.run_cli("init", "broken.jjp", *names, "unreadable.mp4", ok=False)
        self.assertFalse((self.dir / "broken.jjp").exists())

    def test_09_script_roundtrip(self):
        request = "调暖一点，保留白色窗帘的细节。"
        (self.dir / "story.md").write_text(request, encoding="utf-8-sig")
        self.command("init", "scripted.jjp", "video.mp4", "--script", "story.md")
        stored = self.read("scripted.jjp")
        self.assertEqual(stored["script"], request)
        self.assertEqual(self.command("brief", "scripted.jjp")["script"], request)
        (self.dir / "another.txt").write_text("先看原图。", encoding="utf8")
        self.assertEqual(
            self.command("brief", "scripted.jjp", "--script", "another.txt")["script"],
            "先看原图。",
        )
        self.assertEqual(self.read("scripted.jjp")["script"], request)
        (self.dir / "wrong.txt").write_bytes(b"a\x00b")
        self.run_cli("init", "rejected.jjp", "--script", "wrong.txt", ok=False)
        self.assertFalse((self.dir / "rejected.jjp").exists())

        for invalid in ["", "  ", "a" * 16001]:
            (self.dir / "wrong.txt").write_text(invalid, encoding="utf8")
            self.run_cli("init", "rejected.jjp", "--script", "wrong.txt", ok=False)
        (self.dir / "wrong.txt").write_bytes(b"\xff\xfeA\x00")
        self.run_cli("init", "rejected.jjp", "--script", "wrong.txt", ok=False)
        self.run_cli(
            "init",
            "rejected.jjp",
            "--script",
            "story.md",
            "--script",
            "another.txt",
            ok=False,
        )
        self.assertFalse((self.dir / "rejected.jjp").exists())

    def test_09b_stale_script(self):
        # The same request may be read by a Windows file picker and an HTML textarea.
        stored = self.read("blank.jjp")
        stored["script"] = "阳光暖一点。\r\n杯子保持青绿色。\r\n"
        self.write("windows.jjp", stored)
        first = self.command("brief", "windows.jjp")
        self.assertNotEqual(self.brief["base"], first["base"])
        plan = dict(self.plan, base=first["base"])
        self.write("warm.json", plan)
        stored["script"] = "阳光暖一点。\n杯子保持青绿色。"
        self.write("textarea.jjp", stored)
        self.command("check", "textarea.jjp", "--plan", "warm.json", "--lang", "en")
        stored["script"] = "改成阴天，降低饱和度。"
        self.write("new-request.jjp", stored)
        output = self.run_cli(
            "apply",
            "new-request.jjp",
            "stale-script.jjp",
            "--plan",
            "warm.json",
            "--lang",
            "en",
            ok=False,
        )
        self.assertIn("Project changed", output)
        self.assertFalse((self.dir / "stale-script.jjp").exists())

    def test_10_language_interoperability(self):
        self.assertIn("交接包", self.run_cli("guide", "--lang", "zh"))
        self.assertIn("Handoff", self.run_cli("--lang", "en", "guide"))
        self.assertIn("Use zh or en", self.run_cli("guide", "--lang", "de", ok=False))
        self.assertEqual(
            self.command("formats", "--lang", "en"), self.command("formats")
        )
        en = self.command("brief", "blank.jjp", "--lang", "en")
        self.assertEqual(en["base"], self.brief["base"])
        self.assertEqual(en["response"]["stage"], "Sample")
        self.assertEqual(en["assets"], self.brief["assets"])
        en_plan = dict(en["response"], shots=self.plan["shots"], note="未翻译 {1}")
        self.write("en-plan.json", en_plan)
        self.command(
            "apply", "blank.jjp", "en.jjp", "--plan", "en-plan.json", "--lang", "zh"
        )
        self.assertEqual(self.read("en.jjp")["note"], "未翻译 {1}")
        self.command("check", "blank.jjp", "--plan", "first.json", "--lang", "en")
        self.command("pack", "blank.jjp", "english.zip", "--lang", "en")
        with ZipFile(self.dir / "english.zip") as z:
            self.assertIn("Handoff", z.read("GUIDE.md").decode("utf-8"))
            self.assertEqual(json.loads(z.read("brief.json"))["base"], en["base"])
        self.assertIn(
            "version",
            self.run_cli(
                "init", "bad-lang.jjp", "--keep", "4", "--lang", "en", ok=False
            ),
        )

    def test_11_color_metadata_language(self):
        self.ffmpeg(
            "-i",
            "video.mp4",
            "-an",
            "-c:v",
            "copy",
            "-bsf:v",
            "h264_metadata=colour_primaries=9:transfer_characteristics=16:matrix_coefficients=9",
            "tagged.mp4",
        )
        self.command("init", "hdr.jjp", "tagged.mp4")
        original = self.command("brief", "hdr.jjp")
        english = self.command("brief", "hdr.jjp", "--lang", "en")
        self.assertEqual(original["base"], english["base"])
        self.assertIn("检测到 HDR", original["assets"][0]["warning"])
        self.assertIn("HDR metadata detected", english["assets"][0]["warning"])

    def test_12_web_guide_templates(self):
        """Read both text attachments as a web assistant would, then open each result."""
        previous = None
        for code, attachment in (("zh", "镜笺说明.txt"), ("en", "JingJian-Web.txt")):
            with self.subTest(language=code):
                guide = (ROOT / attachment).read_text(encoding="utf-8-sig")
                start = guide.index("\n{\n") + 1
                p, _ = json.JSONDecoder().raw_decode(guide[start:])
                self.assertEqual(p["format"], "jingjian/1")
                self.assertEqual(p["bin"], p["versions"][0]["originalBin"])
                self.assertEqual(p["state"], p["clips"][p["active"]]["state"])
                self.assertEqual(p["source"], p["clips"][p["active"]]["source"])
                normalized = {**p, "title": "Trial"}
                if previous is not None:
                    self.assertEqual(normalized, previous)
                previous = copy.deepcopy(normalized)
                # Substitute a real local clip for the example. Leave the grade
                # and the project defaults from the plain-text template intact.
                name = "video.mp4"
                size = (self.dir / name).stat().st_size
                for ref in [p, *p["bin"], *p["clips"], *p["versions"][0]["originalBin"]]:
                    ref.update(source=name, sourceName=name, sourceBytes=size)
                p["clips"][0].update(width=320, height=180, fps=25)
                file = f"from-web-{code}.jjp"
                self.write(file, p)
                brief = self.command("brief", file, "--lang", code)
                self.assertEqual(brief["version"], "V02")
                self.assertEqual(brief["duration"], 4)
                self.assertEqual(brief["versionPolicy"]["original"], "V01")
                self.assertEqual(brief["versionPolicy"]["limit"], 8)
                self.assertTrue(brief["versionPolicy"]["keepOriginal"])
                self.assertEqual(brief["look"]["temperature"], 6)
                self.assertEqual(brief["look"]["intensity"], 100)
                self.assertEqual(len(brief["clips"]), 1)
                self.assertEqual(len(brief["audio"]), 0)
                self.assertEqual(brief["assets"][0]["name"], name)


if __name__ == "__main__":
    unittest.main(verbosity=2)
