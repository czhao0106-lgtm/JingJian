# 开发指南

## 获取源码

主分支 `main` 存放源代码。安装包和跟练包单独放在 `downloads` 分支。网络较慢时，可只取源码和最近一次提交。

~~~powershell
git clone --single-branch --branch main --depth 1 https://github.com/czhao0106-lgtm/JingJian.git
cd JingJian
~~~

需要完整的主分支历史时去掉 `--depth 1`。发布页和中英文首页的下载地址指向特定提交。更新预览版时保留已发布的提交，核对下载包与校验值，再更新入口。

## 构建

目标为 Windows 10/11 x64。需要 Visual Studio 2022 或更新版本的 x64 桌面 C++ 工具、MSBuild、Roslyn、.NET Framework 4.8 桌面开发组件。编译本身不需要联网。`-CheckJavaScript` 使用 Node.js。媒体测试依赖 PATH 中的 FFmpeg 与 ffprobe。扩展测试依赖 Python 3.9+ 和可选的 Playwright，仅用于开发。

~~~powershell
.\build.ps1 -CheckJavaScript -TestSetup
.\tests\Test-Media.ps1
python -X utf8 .\tests\test_assistant.py
python -X utf8 .\tests\test_exports.py
python -X utf8 .\tests\test_reverse.py
.\tools\Pack.ps1 -SkipBuild
.\tools\Pack.ps1 -SourceOnly
~~~

`build.cmd` 调用同一构建脚本。默认输出 `app\镜笺.exe`、`app\engine\jingjian-cli.exe`、`app\engine\JingJianPixels.dll` 和根目录的 `Setup.exe`。使用 `-TestWindow` 单独构建窗口测试，正式程序不包含测试控制器。完整步骤见 [验证清单](validation.md)。

`build.ps1` 明确列出 C# 文件、校验 WebView2 SDK 固定摘要，并从 `src/ui` 嵌入本地前端资源。桌面程序内含命令行和像素引擎。若旁边的 `engine\jingjian-cli.exe` 和内嵌版本相同，交接说明优先使用此固定路径。安装器和运行程序互相独立，均不需要在线包管理器。

## 一次迭代怎么做

1. 以当前主分支为基线，为一项需求单开分支。先复现，再补测试。提交里说明使用场景、兼容性和验证结果。
2. 兼容增加字段须有旧工程默认值。破坏性变更引入新格式并保留旧格式读取器。`jingjian/1` 为本地工程，`jingjian/brief-1` 为对外清单，`jingjian/plan-1` 为受限增量。不要直接把工程模型当作聊天接口。
3. 修改交接时核对 `src/Assist.cs`、`Brief.cs`、`Plan.cs`、`StudioAssist.cs` 和 `skills/jingjian`。`schema` 命令、桌面和交接包使用同一份嵌入的 Schema。编号、素材时长、剪辑起点和手调冲突仍由应用验证。
4. 修改默认版数时同步检查 `Project.NormalizeVersions`、`src/ui/versions.js`、Skill、协议和测试。记住内部快照与磁盘文件是两件事。预览不落盘修改原工程。 同步核对根目录的 `镜笺说明.txt` 和 `JingJian-Web.txt`，测试会用两份说明里的 JSON 创建临时工程并交给 CLI 验证。
5. 打包前更新 `AssistantCli.Version`、程序集版本、安装器标题、启动页、测试预期、变更记录与打包版本。附加的预览后缀只用于分发文件名。
6. 调整 `tools/Pack.ps1` 的文件清单，确保新来源文件和声明进入源码包，用户包只包含运行与接入所需内容。安装器目标文件清单在 `tools/Setup.cs`。公开发布前检查源代码、提交记录、截图、凭据和授权。打包与发布是分开的步骤。

## 从哪里开始改

| 想修改的部分 | 入口 | 配套代码 |
| --- | --- | --- |
| 启动、存储与工程选择 | `src/Program.cs`、`src/Storage.cs`、`src/Files.cs` | `src/ui/workspace.js`、`src/ui/workspace.css` |
| 界面双语 | `src/ui/language.js`、`src/ui/english.js` | `src/Language.cs`、`tools/Setup.cs`、`src/Cli.cs` |
| 导出格式与混音 | `src/ExportFormats.cs`、`src/Render.cs` | `src/ui/projects.js`、`src/Files.cs`、`tests/test_exports.py` |
| 界面、按钮与键位 | `src/ui/index.html`、`src/ui/app.js` | `core.js`、`skin.css`、`panels.css` |
| 素材箱与源片裁切 | `src/ui/library.js` | `Media.cs` 探测、缩略图和代理，`ScreenBank.cs` 缓存 |
| 时间线、原声与独立声音 | `src/ui/timeline.js`、`playback.js` | `Sequence.cs`、`Render.cs` |
| 调色与 LUT | `src/Color.cs`、`Lut.cs` | `ui/panels.js`、`monitor.js` |
| 局部遮罩与关键帧 | `src/ui/area.js`、`keyframes.js`、`animated-mask.js` | `Sequence.cs`、`Pixels.cs`、`native/Pixels.cpp` |
| 助手入口、交接与接收 | `src/ui/assistant.js`、`src/StudioAssist.cs` | `Assist.cs`、`Plan.cs`、`Brief.cs`、`skills/jingjian` |
| 原版和轮换 | `src/Assist.cs`、`src/ui/versions.js` | `Sequence.cs`、`projects.js`、`details.js` |
| 代理与缓存 | `src/ScreenBank.cs`、`src/ui/previews.js` | `Files.cs`、`StudioAssist.cs`、`playback.js`、`library.js` |
| 安装与回退 | `tools/Setup.cs` | `tests/SetupCheck.cs` |
| 参数、版本、过程回看 | `src/Model.cs`、`src/ui/details.js`、`projects.js` | `Report.cs` |
| 命令行 | `src/Cli.cs` | 图形界面和命令行共用工程模型与渲染器 |
| 图标和打包 | `tools/Brand.cs`、`build.ps1`、`tools/Pack.ps1` | `src/assets`、`src/ui/logo.png` |

## 维护双语界面

只支持 `zh` 和 `en`。C# 的提示用 `L.T(中文, 英文)`。前端静态控件由 `bindShell` 建立映射。动态文本用 `tx` 标签模板，先翻译作者写的文字，再插入用户值。把新英文句子加到 `english.js`，按原文保留 `{0}` 一类占位符。用户脚本、文件名、时间点意见和 JSON 字段不走词典。语言偏好单独写入 `language.txt`。切换时用同一工程刷新界面，不要重建时间线或撤销栈。

## 窗口与引擎

Windows Forms 承载 WebView2。HTML、脚本、样式与控件图标嵌在主程序内。`editor.jingjian.invalid` 对应本机资源，`media.jingjian.invalid` 只映射到当前会话的监看目录。界面通过 `rpc` 向 `Studio.InvokeRequest` 发送消息。接收新命令时校验来源、输入路径和文件类型，并为长操作传递取消信号。

`currentDoc()` 返回当前工程。时间线没有视频时，`blankDoc` 持有工程与素材箱，`P` 为空。有视频后，`P.clips[P.active].state` 是当前片段。保存前 `syncP()` 同步顶层 `state`、`source`、`time`。`bin` 记录素材、入点、出点和收藏状态。预览地址与代理文件不写进工程。旧文件缺少 `bin` 时，从已使用片段建立素材箱。

修改参数时短操作调用 `change`。拖动操作在开始时调用 `begin`，结束时调用 `commit`，避免每个鼠标事件都占用一次撤销。新增需要保存的字段时，将默认值、上下限、界面、版本恢复、命令行与导出一起检查。

## 播放方向与速度

`Edit.reverse`、`Sound.reverse` 默认 `false`，`speed` 始终为正。片段区间 `[start, end)` 使用原片秒，时长为 `(end − start) / speed`。倒放裁切边界为 `end − 片段内成片秒 × speed`，分割后先播放原片时间较大的部分。显示采样从出点之前的最后一帧开始。`Model.cs` 的 `ReverseIndex`、`SourceAt`、`LocalAt` 和 `core.js` 中的对应函数共同约定帧舍入、标记和选区定位。

`reverse.js` 与 `Media.ReverseProxy` 按需生成最长 4 秒、最多 120 帧的倒放视频窗口，独立声音窗口最长 12 秒。WebView2 按正速度播放。`Render.EmitReverse` 使用原片逐段读取，按像素格式估算每组原生帧约 96 MiB 的预算，最少一帧，最多 120 帧。解码器、调色、输出帧和编码器另需内存。声音按立体声采样对分块倒序混入，淡入淡出用时间线位置计算。慢放重复原片帧，未插帧。

## 遮罩动画

每个区域含固定拓扑的 `points`。坐标相对于原始画面宽高，左上角为原点。`keys` 里的每个对象包含 `time`、`points`、`feather`、`opacity`。关键帧时间使用原素材秒数，同一组关键帧的顶点数量、次序必须相同。羽化以画面短边百分比计算，范围 0 到 50。不透明度为 0 到 100。选区颜色在 `grade` 中独立保存。

~~~text
正放原素材时间 = 片段入点 + (时间线位置 - 片段起始位置) × 速度
倒放原素材帧号 = ceil(出点 × 原帧率) − 1 − floor(片段内成片秒 × 速度 × 原帧率)
~~~

`interpolation` 支持 `linear`、`smooth`、`hold`。首尾之外延用最近一帧。`maskAt` 和 `Region.At` 应保持相同的行为。两段拆分后保留原素材时间，修改某一段时只影响该段的拷贝。无关键帧的旧工程继续使用 `dx`、`dy` 的起止位移。

WebGL 2 在预览时为动态选区生成 R8 权重纹理。原片渲染通过 C++ 计算有符号距离和羽化权重，使用 16 位 RGB 中间数据。调色网格和监看代理与原片导出精度不同，验收时同时看预览和原片渲染结果。

## 校验和维护

- `tests/Test-Media.ps1` 用生成的灰卡和音调验证渲染器。第 0、15、30、45、60、89 帧的亮区重心应跟随设定路径移动，最后一个关键帧之后应停留。
- `tests/Test-Window.ps1` 只驱动单独编译的 `WindowCheck.exe`。场景文件为 `tests/window-smoke.txt`。测试工作区在 `build/test-data`，仅使用可信的测试脚本。
- `.clang-format` 与 `.prettierrc.json` 给出 C++、C# 和前端的排版规则。预生成的 `icons.js` 为 Tabler 图标子集，修改图标时一并保留来源和第三方声明。
- 新建源文件后，如需编译进程序，请更新 `build.ps1`。要进入源码包，还须添加到 `tools/Pack.ps1` 的公开文件清单。不要把工程或测试媒体加入该清单。
