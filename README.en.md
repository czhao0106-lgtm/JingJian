# JingJian · 镜笺

[简体中文](README.md) · [Command line](docs/cli.md) · [Development](docs/development.md)

**Comfortable editing video but new to color grading? Start with a grade from your AI assistant.**

JingJian is a small Windows desktop tool. Describe the look, compare a draft against the same source frame, then adjust the grade in an editable project. Your assistant can also trim the footage and mix audio when asked.

**[Download for Windows x64 · 749 KB](https://raw.githubusercontent.com/czhao0106-lgtm/JingJian/ab64a832229f4b9c25ee3a6c0cdd10a79620c3da/JingJian-2.1.0-preview.5-Windows-x64.zip)**　[Practice pack · 8.7 MB](https://raw.githubusercontent.com/czhao0106-lgtm/JingJian/ab64a832229f4b9c25ee3a6c0cdd10a79620c3da/JingJian-2.1.0-preview.5-Practice.zip)　[Releases](https://github.com/czhao0106-lgtm/JingJian/releases)　[Checksums](https://raw.githubusercontent.com/czhao0106-lgtm/JingJian/ab64a832229f4b9c25ee3a6c0cdd10a79620c3da/SHA256SUMS.txt)

Choose one download. The practice pack includes the same installer, two shots, a short script and editable examples. The 2.1.0-preview.5 build is unsigned. [Check the requirements](#install) before starting.

> Make the sunlight a little warmer. Keep the cup teal and preserve the bright rim. Let me see a three-second sample first.

![Editing a grade in JingJian with English controls](docs/editor-en.png)

## Install

1. Use Windows 10 or 11 x64 with .NET Framework 4.8 and a WebGL 2 capable GPU driver. Check that [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) is available.
2. Get [FFmpeg for Windows](https://ffmpeg.org/download.html#build-windows) with libx264 and AAC. Put `ffmpeg.exe` and `ffprobe.exe` in `%LOCALAPPDATA%\JingJian\Tools` or on PATH. Restart the app and your local assistant.
3. Extract the entire Windows zip into a writable folder. Run `Setup.exe` and choose **English**. The installer uses `%LOCALAPPDATA%\Programs\JingJian` and keeps data under `%LOCALAPPDATA%\JingJian`. To run the portable edition, open `app\镜笺.exe` and keep the adjacent `JingJianData` folder with it.
4. Switch between **English** and **简体中文** in setup, at the top of Home or in the editor. The app remembers the choice. Project names, user text, media paths and the plan format are independent of the UI language.

FFmpeg, WebView2 Runtime and AI models are separate. The installer does not fetch them.

## Start from short clips in a web chat

A web chat cannot see JingJian on your computer. [JingJian-Web.txt](JingJian-Web.txt) provides a small template for the editable project. The assistant writes the grade and edit points. JingJian previews and renders them locally. You can leave the installer, Skill, local path and repository URL out of the chat.

1. Use a conversation that can inspect ZIP files, analyze media and create downloadable attachments. Share the English guide, your short clips in a single ZIP and your script. Share only authorized material.
2. Describe your goal. For example, “Warm up the sunlight and keep the cup teal. Follow my script. Use the JingJian guide to return one ZIP with an editable .jjp and its media.”
3. Extract the entire reply, check the referenced files and drop the `.jjp` onto Home. Use **Split** to compare, switch back to **Graded**, then adjust **Color → Project look → Strength**.

For an existing project, use the handoff below so you can preserve earlier versions and manual edits.

## Work on a local project

Drop your video and a single script onto Home. Use a UTF-8 TXT, MD, SRT or VTT file up to 16,000 UTF-16 code units and 128 KiB. You can also type a request directly in **AI assistant**. A subtitle file gives the assistant context. This step does not add a subtitle track.

- **Local Codex.** Optionally install the bundled [Skill](skills/jingjian/SKILL.md) with Setup. Start a new conversation and type `$jingjian` with the project path or pasted handoff. The client controls automatic matching and file access.
- **Other local assistants.** Choose **Local assistant → Copy instructions**, save if prompted and paste into an assistant that can read those files and run commands on your computer.
- **Web chat with an existing project.** Choose **Chat package**. Review the ZIP before sharing. It contains file names, reference frames, settings, the script and open comments. Optional proxies include picture and sound for the selected ranges. Ask for `plan.json` and import the reply in JingJian.

JingJian never uploads footage on its own. A local assistant may use cloud services depending on its settings. Only share material you have permission to share.

Keep the project open to see a staged draft. Compare the grade with the source before loading it. In **Color**, use **Project look** to reduce the strength, or correct individual shots. Press M to leave a timed comment. Save a working copy after accepting the first draft. Use that copy for later revisions.

## Reverse and slow motion

Select a clip and choose **Edit → Speed and direction**. Choose **Reverse** and **0.5×** to play a two-second shot backwards over four seconds. Use **Forward** to change direction or **1×** to reset speed independently. Linked sound follows the picture. Independent tracks keep their own settings.

You can also ask an assistant to reverse just the second shot at half speed and keep the music at normal speed. The controls stay editable after you load the draft. Reverse requires 2.1.0-preview.5 or later.

## Safeguards and limits

- The original version stays in the project, even if it was an empty timeline. Keep 5–10 versions, including the original and the current one. The default is 8. Previewing does not use a slot. Rotation only removes the oldest eligible snapshot in the project.
- User adjustments are protected. Locks can reserve color or editing decisions. Send a new brief after changing the project.
- A `.jjp` references the original files. Back up both the project and its media. Updates can roll back one application version. Uninstall leaves user data in place.
- Up to 500 distinct files per project, including retained history. Up to 200 video clips and 200 independent audio clips per timeline. Preview media is prepared on demand. The default cache target is 8 GiB. Split large jobs by scene.

## Export

Video formats include MP4, M4V, MOV, MKV and WebM. Turn off audio for silent video. Export timeline audio as WAV, MP3, M4A, FLAC, Opus or AIFF. Other outputs include stills, comparison images and a global LUT. The grading pipeline targets SDR Rec.709. Confirm input transforms for Log and HDR. Encoding depends on your FFmpeg build and hardware.

~~~powershell
$jj = Join-Path $env:LOCALAPPDATA 'Programs\JingJian\engine\jingjian-cli.exe'
& $jj --lang en doctor
& $jj guide --lang en
& $jj formats
& $jj init .\start.jjp .\clip.mp4 --script .\notes.txt --lang en
& $jj brief .\start.jjp --lang en
~~~

The CLI also accepts `JINGJIAN_LANG=en`. The format list describes supported combinations. It does not test your GPU or installed codecs.

[Build and test](docs/development.md) · [Compatibility and tests](docs/validation.md) · [Plan schema](skills/jingjian/references/plan-v1.schema.json) · [Contributing](CONTRIBUTING.md)

JingJian code is available under the [MIT License](LICENSE). Retain copyright and license notices. [Third-party components](THIRD_PARTY_NOTICES.md) have their own terms.
