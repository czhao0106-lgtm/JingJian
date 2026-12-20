[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$base = Join-Path $root 'build'
$app = Join-Path $base 'WindowCheck.exe'
if (-not (Test-Path -LiteralPath $app)) { throw '请先执行 .\build.ps1 -TestWindow。' }
$qa = Join-Path $base 'test-data\qa'
New-Item -ItemType Directory -Path $qa -Force | Out-Null
$name = 'Workspace-' + [guid]::NewGuid().ToString('N').Substring(0,8)
& ffmpeg.exe -v error -nostdin -f lavfi -i 'testsrc2=size=640x360:rate=30:duration=4' -c:v libx264 -pix_fmt yuv420p -colorspace bt709 -n (Join-Path $qa "$name.mp4")
if ($LASTEXITCODE -ne 0) { throw '测试视频生成失败。' }
& ffmpeg.exe -v error -nostdin -f lavfi -i 'sine=frequency=480:duration=2:sample_rate=48000' -c:a pcm_s24le -n (Join-Path $qa "$name.wav")
if ($LASTEXITCODE -ne 0) { throw '测试音频生成失败。' }
$script = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'window-smoke.txt')).Replace('FIXTURE',$name)
[IO.File]::WriteAllText((Join-Path $qa 'test-window.txt'),$script,[Text.UTF8Encoding]::new($false))
$window = Start-Process -FilePath $app -WorkingDirectory $base -WindowStyle Hidden -PassThru
if (-not $window.WaitForExit(200000)) { throw '窗口检查超时。' }
$result = Get-Content -LiteralPath (Join-Path $qa 'window-log.txt') -Encoding UTF8 -Raw
if ($window.ExitCode -ne 0 -or $result -match 'TIMEOUT|ERROR |Uncaught|reject ' -or $result -notmatch 'PASS-WINDOW' -or $result -notmatch 'finished') {
    throw "窗口检查未通过。$result"
}
Write-Output 'PASS  Home / drag & drop / source trim / keys / save / reload'
