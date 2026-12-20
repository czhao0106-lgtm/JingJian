# Explicit allow-list. Never zip a working tree, build folder or user directory.
[CmdletBinding()]
param(
    [switch]$SourceOnly,
    [switch]$SkipBuild,
    [string]$Version='2.0.0'
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
if ($Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$') {
    throw '版本号格式错误。'
}
if (-not $SourceOnly -and -not $SkipBuild) {
    & (Join-Path $root 'build.ps1')
}
$files=@(
    '.clang-format'
    '.editorconfig'
    '.gitattributes'
    '.gitignore'
    '.prettierrc.json'
    'README.md'
    'THIRD_PARTY_NOTICES.md'
    'build.cmd'
    'build.ps1'
    'docs/cli.md'
    'docs/development.md'
    'docs/home.png'
    'licenses/Tabler-LICENSE.txt'
    'licenses/WebView2-LICENSE.txt'
    'licenses/WebView2-NOTICE.txt'
    'src/Cli.cs'
    'src/Color.cs'
    'src/Files.cs'
    'src/Lut.cs'
    'src/Media.cs'
    'src/Model.cs'
    'src/Pixels.cs'
    'src/Program.cs'
    'src/Render.cs'
    'src/Report.cs'
    'src/ScreenBank.cs'
    'src/Sequence.cs'
    'src/Storage.cs'
    'src/assets/jingjian.ico'
    'src/native/Pixels.cpp'
    'src/native/compile.cmd'
    'src/ui/animated-mask.js'
    'src/ui/app.js'
    'src/ui/area.js'
    'src/ui/core.js'
    'src/ui/details.js'
    'src/ui/icons.js'
    'src/ui/index.html'
    'src/ui/keyframes.css'
    'src/ui/keyframes.js'
    'src/ui/library.js'
    'src/ui/logo.png'
    'src/ui/monitor.js'
    'src/ui/panels.css'
    'src/ui/panels.js'
    'src/ui/playback.js'
    'src/ui/projects.js'
    'src/ui/skin.css'
    'src/ui/timeline.js'
    'src/ui/workspace.css'
    'src/ui/workspace.js'
    'tests/Test-Media.ps1'
    'tests/Test-Window.ps1'
    'tests/WindowCheck.cs'
    'tests/window-smoke.txt'
    'tools/Brand.cs'
    'tools/Pack.ps1'
    'vendor/WebView2/Microsoft.Web.WebView2.Core.dll'
    'vendor/WebView2/WebView2Loader.dll'
)
$kind='Source'
if (-not $SourceOnly) { $kind='Windows-x64'; $files+='app/镜笺.exe' }
$dist=Join-Path $root 'dist'
New-Item -ItemType Directory -Path $dist -Force | Out-Null
$filename="JingJian-$Version-$kind.zip"
$zip=Join-Path $dist $filename
if (Test-Path -LiteralPath $zip) {
    $tag=Get-Date -Format 'yyyyMMdd-HHmmss'
    $zip=Join-Path $dist "JingJian-$Version-$kind-$tag.zip"
}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($rel in $files) {
    $item = Get-Item -LiteralPath (Join-Path $root $rel) -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "不能打包非普通文件 $rel。"
    }
}
$stream = [IO.File]::Open($zip,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try {
    $archive = [IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Create,$true,[Text.Encoding]::UTF8)
    try {
        foreach ($rel in $files) {
            $file=Join-Path $root $rel
            $entry=[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$file,("JingJian/"+$rel),[IO.Compression.CompressionLevel]::Optimal)
        }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
$verify=[IO.Compression.ZipFile]::OpenRead($zip)
try {
    if ($verify.Entries.Count -ne $files.Count) { throw '打包数量异常。' }
    foreach ($entry in $verify.Entries) {
        if (-not $entry.FullName.StartsWith('JingJian/') -or $entry.FullName.Contains('..') -or $entry.Length -le 0) {
            throw "压缩包条目无效 $($entry.FullName)"
        }
        $path=Join-Path $root $entry.FullName.Substring(9)
        $sha=[Security.Cryptography.SHA256]::Create()
        $s=$entry.Open()
        try { $digest=[BitConverter]::ToString($sha.ComputeHash($s)).Replace('-','') }
        finally { $s.Dispose(); $sha.Dispose() }
        if ($digest -ne (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash) {
            throw "压缩包校验失败 $path"
        }
    }
} finally { $verify.Dispose() }
Get-FileHash -LiteralPath $zip -Algorithm SHA256 | Format-List Path,Hash
