# 开发指南

## 从哪里开始改

| 想修改的部分 | 入口 | 配套代码 |
| --- | --- | --- |
| 启动、存储与工程选择 | `src/Program.cs`、`src/Storage.cs`、`src/Files.cs` | `src/ui/workspace.js`、`src/ui/workspace.css` |
| 中文界面、按钮与键位 | `src/ui/index.html`、`src/ui/app.js` | `core.js`、`skin.css`、`panels.css` |
| 素材箱与源片裁切 | `src/ui/library.js` | `Media.cs` 探测、缩略图和代理，`ScreenBank.cs` 缓存 |
| 时间线、原声与独立声音 | `src/ui/timeline.js`、`playback.js` | `Sequence.cs`、`Render.cs` |
| 调色与 LUT | `src/Color.cs`、`Lut.cs` | `ui/panels.js`、`monitor.js` |
| 局部遮罩与关键帧 | `src/ui/area.js`、`keyframes.js`、`animated-mask.js` | `Sequence.cs`、`Pixels.cs`、`native/Pixels.cpp` |
| 参数、版本、过程回看 | `src/Model.cs`、`src/ui/details.js`、`projects.js` | `Report.cs` |
| 命令行 | `src/Cli.cs` | 图形界面和命令行共用工程模型与渲染器 |
| 图标和打包 | `tools/Brand.cs`、`build.ps1`、`tools/Pack.ps1` | `src/assets`、`src/ui/logo.png` |

## 窗口与引擎

Windows Forms 承载 WebView2。HTML、脚本、样式与控件图标嵌在主程序内。`editor.jingjian.invalid` 对应本机资源，`media.jingjian.invalid` 只映射到当前会话的监看目录。界面通过 `rpc` 向 `Studio.InvokeRequest` 发送消息。接收新命令时校验来源、输入路径和文件类型，并为长操作传递取消信号。

`currentDoc()` 返回当前工程。时间线没有视频时，`blankDoc` 持有工程与素材箱，`P` 为空。有视频后，`P.clips[P.active].state` 是当前片段。保存前 `syncP()` 同步顶层 `state`、`source`、`time`。`bin` 记录素材、入点、出点和收藏状态。预览地址与代理文件不写进工程。旧文件缺少 `bin` 时，从已使用片段建立素材箱。

修改参数时短操作调用 `change`。拖动操作在开始时调用 `begin`，结束时调用 `commit`，避免每个鼠标事件都占用一次撤销。新增需要保存的字段时，将默认值、上下限、界面、版本恢复、命令行与导出一起检查。

## 遮罩动画

每个区域含固定拓扑的 `points`。坐标相对于原始画面宽高，左上角为原点。`keys` 里的每个对象包含 `time`、`points`、`feather`、`opacity`。关键帧时间使用原素材秒数，同一组关键帧的顶点数量、次序必须相同。羽化以画面短边百分比计算，范围 0 到 50。不透明度为 0 到 100。选区颜色在 `grade` 中独立保存。

~~~text
原素材时间 = 片段入点 + (时间线位置 - 片段起始位置) × 速度
~~~

`interpolation` 支持 `linear`、`smooth`、`hold`。首尾之外延用最近一帧。`maskAt` 和 `Region.At` 应保持相同的行为。两段拆分后保留原素材时间，修改某一段时只影响该段的拷贝。无关键帧的旧工程继续使用 `dx`、`dy` 的起止位移。

WebGL 2 在预览时为动态选区生成 R8 权重纹理。原片渲染通过 C++ 计算有符号距离和羽化权重，使用 16 位 RGB 中间数据。调色网格和监看代理与原片导出精度不同，验收时同时看预览和原片渲染结果。

## 校验和维护

- `tests/Test-Media.ps1` 用生成的灰卡和音调验证渲染器。第 0、15、30、45、60、89 帧的亮区重心应跟随设定路径移动，最后一个关键帧之后应停留。
- `tests/Test-Window.ps1` 只驱动单独编译的 `WindowCheck.exe`。场景文件为 `tests/window-smoke.txt`。测试工作区在 `build/test-data`，仅使用可信的测试脚本。
- `.clang-format` 与 `.prettierrc.json` 给出 C++、C# 和前端的排版规则。预生成的 `icons.js` 为 Tabler 图标子集，修改图标时一并保留来源和第三方声明。
- 新建源文件后，如需编译进程序，请更新 `build.ps1`。要进入源码包，还须添加到 `tools/Pack.ps1` 的公开文件清单。不要把工程或测试媒体加入该清单。
