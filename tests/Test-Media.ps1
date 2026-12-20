[CmdletBinding()]
param([string]$CliPath)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$cli = if ($CliPath) { (Resolve-Path -LiteralPath $CliPath).Path } else { Join-Path $root 'build\engine\jingjian-cli.exe' }
if (-not (Test-Path -LiteralPath $cli)) { throw '请先运行 build.ps1。' }
$test = Join-Path $root ('build\media-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $test | Out-Null
$utf8 = [Text.UTF8Encoding]::new($false)
Push-Location -LiteralPath $test
try {
    # Synthetic fixtures are generated locally, never shipped in a repository.
    & ffmpeg -v error -nostdin -f lavfi -i 'color=c=0x888888:s=640x360:r=30:d=4' -f lavfi -i 'sine=frequency=440:duration=4:sample_rate=48000' -c:v libx264 -threads 2 -pix_fmt yuv420p -colorspace bt709 -c:a aac -n 'source.mp4'
    if ($LASTEXITCODE -ne 0) { throw 'FFmpeg 测试片生成失败。' }
    $before = (Get-FileHash -LiteralPath 'source.mp4').Hash
    $left = @(@(0.07,0.28),@(0.31,0.28),@(0.31,0.72),@(0.07,0.72))
    $right = @(@(0.69,0.28),@(0.93,0.28),@(0.93,0.72),@(0.69,0.72))
    $patch = @{
        edit = @{ start = 0.5; end = 3.5 }
        regions = @(@{
            name = '跟随移动'; kind = 'rect'; points = $left; interpolation = 'linear'
            grade = @{ exposure = 1.3 }
            keys = @(
                @{ time = 0.5; points = $left; feather = 5; opacity = 100 },
                @{ time = 2.5; points = $right; feather = 12; opacity = 60 }
            )
        })
    }
    [IO.File]::WriteAllText((Join-Path $test 'patch.json'),($patch | ConvertTo-Json -Depth 20),$utf8)
    & $cli new source.mp4 test.jjp --patch patch.json
    if ($LASTEXITCODE -ne 0) { throw '不能新建测试工程。' }
    & $cli render test.jjp result.mp4 --fps 30
    if ($LASTEXITCODE -ne 0) { throw '渲染失败。' }
    $info = & ffprobe -v error -show_streams -of json result.mp4 | ConvertFrom-Json
    $v = $info.streams | Where-Object codec_type -eq 'video'
    $a = $info.streams | Where-Object codec_type -eq 'audio'
    if ($v.codec_name -ne 'h264' -or $v.width -ne 640 -or $v.height -ne 360 -or $v.nb_frames -ne 90 -or
        $a.codec_name -ne 'aac' -or [math]::Abs([double]$a.duration - 3) -gt 0.03) { throw '编码、尺寸、帧数或声音时长错误。' }
    # Measure exported pixels at the start, halfway, end and after the last key.
    & ffmpeg -v error -nostdin -i result.mp4 -an -threads 1 -pix_fmt gray -f rawvideo -n frames.gray
    if ($LASTEXITCODE -ne 0) { throw '渲染结果解码失败。' }
    $raw = [IO.File]::ReadAllBytes((Join-Path $test 'frames.gray'))
    if ($raw.Length -ne 90*640*360) { throw '解码帧数异常。' }
    $expected = @( @(0,122), @(15,221), @(30,320), @(45,419), @(60,518), @(89,518) )
    foreach ($pair in $expected) {
        $index=$pair[0]; $center=$pair[1]; $row=($index*360+180)*640
        $base=[int]$raw[$row+8]; $lit=[int]$raw[$row+$center]
        $sum=0.0; $moment=0.0
        for ($x=0; $x -lt 640; $x++) {
            $weight=[math]::Max(0,([int]$raw[$row+$x])-$base-3)
            $sum+=$weight; $moment+=$x*$weight
        }
        $actual=[math]::Round($moment/[math]::Max([double]1,$sum),1)
        if ($lit -lt $base+25 -or [math]::Abs($actual-$center) -gt 4) { throw "遮罩第 $index 帧中心错误，预期 $center，实测 $actual。" }
        Write-Output "Frame $index  center=$actual  light=$lit  background=$base"
    }
    if ((Get-FileHash -LiteralPath 'source.mp4').Hash -ne $before) { throw '原片发生变化。' }
    Write-Output 'PASS  H.264 / AAC  640x360  90 frames  keyed mask'
} finally { Pop-Location }
