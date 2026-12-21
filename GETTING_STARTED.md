# 第一次使用镜笺

[English quick start](#english-quick-start)

镜笺让调色新手先看一版 AI 调色，再自己动手微调。视频和脚本可以一起拖入。需要剪片时，再把切点和声音要求写进脚本。

## 1. 准备电脑

需要 Windows 10/11 x64、.NET Framework 4.8、支持 WebGL 2 的显卡驱动，以及以下两个独立组件。

- [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) 用于显示编辑窗口。已安装的电脑可直接使用。
- [FFmpeg](https://ffmpeg.org/download.html#build-windows) 用于读片和导出。选择包含 `ffmpeg.exe`、`ffprobe.exe`、libx264 和 AAC 的 Windows x64 版本。将这两个文件放到 `%LOCALAPPDATA%\JingJian\Tools\` 或加入 PATH，随后重新打开镜笺和本机助手。

镜笺本身不包含 AI 模型、WebView2 Runtime 或 FFmpeg。安装器不联网下载组件。

## 2. 安装或便携运行

完整解压 Windows 压缩包。直接从压缩包窗口运行可能找不到配套文件。

| 用法 | 入口 | 数据 |
| --- | --- | --- |
| 安装到当前用户，推荐用于长期协作 | 双击 `Setup.exe`，可选勾选 Codex Skill，再点「安装镜笺」 | `%LOCALAPPDATA%\JingJian\` 下分为工程、成片、缓存、自动草稿 |
| 便携使用 | 双击 `app\镜笺.exe` | 默认使用程序旁边的 `JingJianData`，请放在可写的本地目录 |

安装器和首页右上角点「English」可切到英文，编辑器里点「EN」。再点「中文」或「简体中文」切回。只有这两种界面语言。选择保存在数据目录 `language.txt`，不改工程、媒体路径或脚本。手动切换不需要重启。

安装版的程序固定在 `%LOCALAPPDATA%\Programs\JingJian\镜笺.exe`。启动后可以从右上角齿轮调整四个数据目录。长片可把缓存和成片放到容量较大的 SSD。修改目录不会自动搬运旧文件。自定义缓存目录在重启后生效。设置了 `JINGJIAN_HOME` 时以该绝对路径为工作根目录。

本机助手可以在 PowerShell 里检查依赖。

~~~powershell
$jj = Join-Path $env:LOCALAPPDATA 'Programs\JingJian\engine\jingjian-cli.exe'
& $jj doctor
~~~

看到 `ready` 为 true 代表找到了两个媒体程序和像素 DLL。它不检测桌面运行时、显示驱动和编码器能否实际运行。便携版在解压根目录把第一行改为 `$jj = (Resolve-Path '.\app\engine\jingjian-cli.exe').Path`。

## 3. 第一次用 AI 调色

**在网页用短片新建工程**

下载包里，`Setup.exe` 旁边的 [镜笺说明.txt](镜笺说明.txt) 就是给网页 AI 的格式说明。英文版是 [JingJian-Web.txt](JingJian-Web.txt)，每次选一份即可。这两份文件留在解压目录，可以单独保存。网页助手无需本机安装路径、Skill 或 GitHub 地址。

1. 只用有权分享的短片。把视频和配乐放在同一层，压成一个 `素材.zip`。脚本写清片名、顺序、时长和声音要求。
2. 选能读取 ZIP、分析素材和生成附件的会话，附上 `镜笺说明.txt`、`素材.zip` 和脚本。输入「阳光暖一点，杯子保持青绿色。按脚本剪好，照镜笺说明把可编辑的 .jjp 和原素材打成 ZIP 给我。」
3. 完整解压回复，检查工程和素材同目录、没有多余的程序，再把 `.jjp` 拖到镜笺首页。在本机检查镜头、切点和色彩。点「划像」比较，切回「调色后」，在「调色 → 全片风格」微调。按 Ctrl+Shift+S 另存到同一目录。

网页输出可能需要修正。附件处理不可用时可以换用获准读写本机文件的助手。已有工程用下方的「聊天交接包」返回 `plan.json`，不要让助手重建整个工程。

**先在镜笺中建立工程**

先打开镜笺。把视频和一份脚本一起拖到首页，镜笺会建立未保存的工程，打开「AI 助手」。在脚本末尾可以继续补充要求。没有脚本时，拖入视频，再点「AI 助手」直接写一句话。

> 阳光暖一点，杯子保持青绿色。先看 3 秒，原片和调色后放在一起。没有提到的切点、顺序和声音都保留。

脚本支持 UTF-8 的 TXT、MD、SRT、VTT，一次一份，文件最多 128 KiB，文本合计最多 16000 个 UTF-16 代码单元。字幕文件作为文字要求提供给 AI，不会自动生成字幕轨。双击素材后可按 I 和 O 选定范围。交接时允许时间线为空。

**从工具目录开始也可以**

如果本机助手支持添加文件夹，可以先把完整解压的镜笺目录拖进会话，再添加视频和脚本。请助手先读 `skills\jingjian\SKILL.md`，用 `app\engine\jingjian-cli.exe` 新建工程并生成可预览方案。只给一个 EXE 不包含这份操作说明。已有工程且助手只能接收附件时，请使用聊天交接包。

**在本机用 Codex**

安装器可将配套 Skill 放到 `%USERPROFILE%\.agents\skills\jingjian\`。在能够访问素材目录的本机 Codex 客户端里开启新会话。客户端支持自动匹配时，提及「镜笺」或 `.jjp` 就可触发。显式写 `$jingjian` 更可靠。

> $jingjian 请打开 D:\短片\初剪.jjp，按 D:\短片\脚本.txt 先试调 8 秒。给我看开头、逆光和收尾，保留我手调的肤色和切点。先发阶段方案，不导出全片。

保持对应工程打开。助手运行 `stage` 后，「AI 助手」旁会显示阶段进度。百分比由助手填写。只发消息或只运行 `check` 不会产生提醒。

**用其他本机助手**

在「AI 助手 → 本机助手」填写脚本，点击「复制交接说明」，粘贴给能运行命令且有素材访问权限的助手。说明中含本机路径，只给可信的本机助手。选过部分素材时可限定本轮范围。

**已有工程，交给网页或手机助手**

选择「AI 助手 → 聊天交接包」。默认只有清单、脚本、意见、参考帧和方案格式说明。要判断动作、声音或卡点，请勾选低清代理。代理按素材入出点生成，会占用更多空间。检查 ZIP 后自行分享。

> 请按这个交接包中的素材和脚本先试调 3 秒，读清单的 versionPolicy、锁定项与手调字段，返回可导入镜笺的 plan.json。先不做全片。

网页助手不能凭本机路径访问你的硬盘。Skill 不授予新权限，不建立远程连接。交接包包含素材文件名、全部时间线参数、未完成意见、所选画面和可能的声音，文字中也可能有个人信息。请确认可以对外分享。

## 4. 预览、微调、继续

1. 查看阶段提醒或「AI 助手 → 导入方案」。核对原片和候选画面、改动与保护提示。画面下方是成片时间，悬停可查原片时间。空时间线需要先采纳剪辑或全部。仅剪辑包含声音，已存在镜头时也可仅采纳调色。
2. 点击「载入方案」，空格播放，Ctrl+Z 可撤销。第一次采纳后保存时选择一个新的工作副本文件名。以后沿用这个副本即可。只查看不会修改工程。
3. 在「调色 → 当前镜头」做逐镜校正，在「全片风格」调总强度。点「保护」可锁住当前镜头的调色、剪辑或解除手调保护。独立声音在剪辑页设置。按 M 写时间点意见。
4. 在「记录」里「留存版本」，或让下一次采纳自动留版。默认 8 版，原版和当前版占用名额。上限可设 5～10。超限时仅轮换内部的非原版旧快照，过程回放也有限额。临时撤销栈只在本次打开期间有效。重要里程碑可用 Ctrl+Shift+S 单独另存。
5. 继续时交给 AI 最新的已保存副本。若镜笺提示方案过期，请重新出清单，让助手重做增量。最后再用原片导出。

### 让某个动作倒放或慢放

选中时间线上的视频，打开「剪辑 → 速度与方向」。只想慢放就直接选 0.75×、0.5× 或 0.25×。只想倒放就点「倒放」。两项可以一起用。想只改中间一小段，先在两端分割，再选中间的片段。点分组右侧的重置按钮可同时恢复正放和原速。

原声跟随画面，配乐等独立音轨可以单独设置。想留住原来的声音，先「分离原声」，再选视频调方向或速度。慢放会重复原有帧，低帧率素材的动作可能有停顿。首次倒放会短暂准备预览，保存工程与导出都不会改动原片。

## 5. 导出

- 在「导出 → 视频」里选 MP4、M4V、MOV、MKV 或 WebM。一般上传视频可先用 MP4 · H.264。需要无声视频时取消「包含声音」。
- 在「导出 → 纯音频」里选 WAV、MP3、M4A、FLAC、Opus 或 AIFF。导出的是整条时间线的混音。若按钮变灰，先检查是否有可听的音轨。
- HEVC、VP9、ProRes 和部分音频格式需要对应的 FFmpeg 编码器。NVIDIA 选项另需支持 NVENC 的显卡和驱动。编码失败可先试 MP4 · H.264 或 WAV。

## 6. 更新、回退与卸载

退出镜笺和命令行，解压新版并打开新版 `Setup.exe`。选择「更新镜笺」会保留上一版程序。再次打开安装器，可点「恢复上一版」或「卸载」。勾选 Skill 时会同时管理对应的技能文件。遇到手动修改过的 Skill，安装器会保留它，可单独更新程序。程序目录含有未受管理或改动过的文件时，安装器会停止，请先备份。工程、素材、成片和个人数据不随卸载删除。

便携版更新请解压到新目录，再指定原来使用的工程和存储目录。保留旧程序与工作目录，确认新版本能正常打开副本后再自行整理。旧版程序可能不理解倒放、全片风格和保护字段，请避免用旧版覆盖新版工程。

## 常用操作

| 操作 | 快捷键 |
| --- | --- |
| 新建、打开、保存、另存 | Ctrl+N、Ctrl+O、Ctrl+S、Ctrl+Shift+S |
| 导入、显示素材箱 | Ctrl+I、B |
| 播放或暂停、设置入点和出点 | 空格、I、O |
| 分割、遮罩关键帧、时间点意见 | S、K、M |
| 撤销、查看完整快捷键 | Ctrl+Z、F1 |

`.jjp` 引用原始媒体，备份时请同时保留原片。建议把原片和工程放在同一目录再迁移。若缺失文件，重新关联后请先另存并核对镜头。

## English quick start

1. Extract the whole Windows zip. Run `Setup.exe`, choose **English**, and optionally enable the Codex Skill. For portable use open `app\镜笺.exe`. Choose **English** on Home or **EN** in the editor. Select **中文** to switch back.
2. Use Windows 10/11 x64, .NET Framework 4.8, a WebGL 2 capable driver and [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Put [FFmpeg](https://ffmpeg.org/download.html#build-windows) with `ffmpeg.exe` and `ffprobe.exe` on PATH or in `%LOCALAPPDATA%\JingJian\Tools`. Restart the app and the assistant.
3. For a new short video in a web chat, attach [JingJian-Web.txt](JingJian-Web.txt) from beside Setup.exe, a ZIP of authorized clips and your script. Use a chat that can inspect media and generate attachments. Ask for one ZIP containing an editable `.jjp` and its media. Check and extract the reply in full. Drop the `.jjp` onto Home. You can keep the guide separately from the installer. The website needs no software, local path, Skill or GitHub URL.
4. For a local workflow, drop your footage and one UTF-8 script (TXT, MD, SRT, VTT) on Home, or describe the look in **AI assistant**. Ask for a short first grade. Select **Copy instructions**, save the project and paste into a local assistant with file and command access. The optional `$jingjian` Skill helps Codex follow the workflow. For web chat, review and share a **Chat package**, then import the returned `plan.json`.
5. Compare the proposed grade with the original. Load it, adjust **Project look**, and save a working copy. The app keeps the original version and 7 others by default. Keep the original media with the `.jjp` when moving or backing up the project.
6. To change one shot, select it in the timeline and choose **Edit → Speed and direction**. Use **Reverse**, **0.25×**, **0.5×** or **0.75×** individually or together. Slow motion reuses source frames. The first reverse preview may take a moment. Linked audio follows the picture. Detach sound first to keep it playing normally.
7. Export video with or without sound, or export only the audio mix. Codec availability depends on FFmpeg and your hardware. Run `jingjian-cli --lang en guide` for assistant instructions.

The installer keeps programs in `%LOCALAPPDATA%\Programs\JingJian` and data in `%LOCALAPPDATA%\JingJian`. Close the app before updating. Rollback and uninstall leave your data intact. The app does not include an AI model or upload your footage.
