# 本地命令行

编译后从仓库根目录运行命令。`shot.mp4` 代表你自己选定的本地视频。仅有便携程序时，首次启动后可在工作目录的 `runtime` 子目录找到本版本 `jingjian-cli.exe` 和像素引擎。建议将 FFmpeg 和 ffprobe 配入 PATH。

~~~powershell
$jj = '.\build\engine\jingjian-cli.exe'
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
& $jj revise .\cut-01.jjp .\cut-02.jjp --patch .\revise.json --version V02
& $jj report .\cut-02.jjp .\proof.jpg --time 1.5 --detail
~~~

`--time` 表示当前源素材的秒数。`--edge` 只缩小长边。`--codec` 可选 `h264`、`nvenc`、`prores` 与 `prores4444`，前两种使用 MP4，后两种使用 MOV。默认保留已有输出，`--force` 允许替换指定的输出文件。空时间线应先在界面中加入素材。全局 LUT 不含空间遮罩、声音或构图。
