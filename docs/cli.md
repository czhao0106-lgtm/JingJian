# 本地命令行

镜笺桌面与 CLI 共用工程、方案校验和渲染代码。PowerShell 示例使用当前用户安装目录。便携包把 `$jj` 改为解压根目录下的 `.\app\engine\jingjian-cli.exe`，编译后也可使用 `.\build\engine\jingjian-cli.exe`。

~~~powershell
$jj = Join-Path $env:LOCALAPPDATA 'Programs\JingJian\engine\jingjian-cli.exe'
& $jj --version
& $jj doctor
& $jj guide
& $jj schema
~~~

`doctor` 返回依赖位置和 `ready` 布尔值。`guide` 给出任何助手都能读的简短规则，`schema` 输出完整的计划 JSON Schema。UTF-8 标准输出用于结果，操作进度和报错写入标准错误流。清单、检查、交接与采纳命令输出 JSON，早期的渲染命令成功时输出文件路径。成功的退出码为 0，调用方应检查 `$LASTEXITCODE`。

## 从一批素材和脚本起剪

~~~powershell
& $jj init .\初剪.jjp .\A.mp4 .\B.mp4 .\环境声.wav --keep 8
& $jj brief .\初剪.jjp --script .\脚本.txt
& $jj pack .\初剪.jjp .\交接.zip --script .\脚本.txt --proxies
~~~

`init` 创建有素材箱、空时间线的工程。已有工程时直接用 `brief`。`--keep` 为 5～10 的整数，默认 8，原版与当前版都算。`brief` 和 `pack` 支持 `--assets ID1,ID2`。需要探测 8 个及以上文件时，命令行向标准错误流报告读取进度。同时最多读取两个文件，素材顺序保持不变。清单含完整时间线参数及 `versionPolicy`，素材筛选只影响素材表、代理与参考帧。`--script` 支持最多 16000 个 UTF-16 代码单元的 UTF-8 文本，文件不超过 128 KiB。

`brief --local` 显式输出所选素材的本机路径，仅用于有本机文件权限的可信助手。`pack` 禁用该选项。代理以素材箱所选范围为准，默认不包含。视频代理最长边不超过 640 像素，15 fps，H.264，存在音轨时带 AAC。音频素材导出 AAC。参考帧为 JPEG，通常每个视频三张，极短片段一张。

## 检查与预览

助手复制 `brief` 中的 `response`，再加入必要字段。完整结构见 [交接协议](../skills/jingjian/references/protocol.md) 和 [JSON Schema](../skills/jingjian/references/plan-v1.schema.json)。每次交接都使用新清单。

~~~powershell
& $jj check .\初剪.jjp --plan .\plan.json
if ($LASTEXITCODE -eq 0) { & $jj stage .\初剪.jjp --plan .\plan.json }
~~~

| 命令 | 作用 |
| --- | --- |
| `check` | 在内存副本中校验，返回候选的 `summary`、版本策略、片段数与时长。没有写入工程。 |
| `stage` | 校验后写入 `初剪.jjp.ai.json`。当前打开该工程的窗口显示阶段和进度。每次是完整候选，覆盖同一工程之前的阶段提示，不自动合并。 |
| `apply` | 校验并生成一个新的可编辑工程。拒绝已存在的输出路径和没有实际改动的方案。 |
| `--only` | `check` 和 `apply` 支持 `all`、`color`、`edit`。`stage` 只接收完整方案，用户在窗口里选择采用范围。 |

~~~powershell
& $jj apply .\初剪.jjp .\工作副本.jjp --plan .\plan.json
& $jj check .\工作副本.jjp --plan .\第二轮.json --only color
~~~

`summary.skipped` 列出保护项和注意事项。工程号不符、基准过期、试图移动锁定镜头起点、超限或认识不了的操作都会被拒绝。遇到冲突，请以用户已改过的工程重新出清单。不要手改 `base`，也不要为删除旧版而扫描用户磁盘。

新工程的当前态是原版，首次采纳时保存为原版快照。之后保留最早原版和最新的若干版。载入时会将缺少保护标志的旧工程中最早留存的一版视作原版。只看阶段预览不占版本。`apply` 明确另存的文件要由用户管理，镜笺只轮换工程内部快照。

## 渲染与早期补丁

`new` 从单个视频创建时间线，`revise` 读取已有时间线。旧式 `--patch` 允许本机文件路径和整组替换，只用于自己编写的可信补丁。聊天助手返回的 JSON 请始终走 `check`、`stage` 或 `apply`。批量 `steps` 一次最多 200 条，只存一份过程快照，具体改动在 `details` 中。


~~~powershell
& $jj --help
& $jj probe .\shot.mp4
& $jj analyze .\shot.mp4
& $jj new .\shot.mp4 .\cut-01.jjp --patch .\grade.json
& $jj still .\cut-01.jjp .\check.png --time 1.5 --edge 1280
& $jj render .\cut-01.jjp .\output.mp4 --fps 30 --codec h264
& $jj audio .\cut-01.jjp .\sound.wav
& $jj cube .\cut-01.jjp .\global.cube
~~~

将以下内容保存为 UTF-8 编码的 `grade.json`。示例适合至少 4 秒的素材，将片段裁至第 0.5 到 3.5 秒，并让一个羽化矩形随时间从左侧移到右侧。

~~~json
{
  "name": "局部亮度调整",
  "edit": { "start": 0.5, "end": 3.5 },
  "regions": [
    {
      "name": "移动区域",
      "kind": "rect",
      "grade": { "exposure": 0.65 },
      "interpolation": "linear",
      "points": [[0.07, 0.28], [0.31, 0.28], [0.31, 0.72], [0.07, 0.72]],
      "keys": [
        {
          "time": 0.5, "feather": 5, "opacity": 100,
          "points": [[0.07, 0.28], [0.31, 0.28], [0.31, 0.72], [0.07, 0.72]]
        },
        {
          "time": 2.5, "feather": 12, "opacity": 60,
          "points": [[0.69, 0.28], [0.93, 0.28], [0.93, 0.72], [0.69, 0.72]]
        }
      ]
    }
  ]
}
~~~

调整旧工程时建议另存。以下补丁可保存为 `revise.json`，对第一个片段修改全局高光，保留原遮罩。`active` 从 0 起算。`regions` 和 `sounds` 会替换各自整个数组，改局部字段时请保留其余所需项目。

~~~json
{"active":0, "grade":{"highlights":-12}, "note":"压低高光，保留亮部纹理。"}
~~~

~~~powershell
& $jj revise .\cut-01.jjp .\cut-02.jjp --patch .\revise.json
& $jj report .\cut-02.jjp .\proof.jpg --time 1.5 --detail
~~~

`--time` 表示当前源素材的秒数。`--edge` 只缩小长边。`--codec` 可选 `h264`、`nvenc`、`prores` 与 `prores4444`，前两种使用 MP4，后两种使用 MOV。默认保留已有输出，`--force` 允许替换指定的输出文件。空时间线可使用助手方案新增镜头。全局 LUT 不含空间遮罩、声音或构图。
