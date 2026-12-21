# Explicit allow-list. Never zip a working tree, build folder or user directory.
[CmdletBinding()]
param(
    [switch]$SourceOnly,
    [switch]$SkipBuild,
    [string]$Version='2.1.0-preview.5'
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
if ($Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$') {
    throw '版本号格式错误。'
}
if (-not $SourceOnly -and -not $SkipBuild) {
    & (Join-Path $root 'build.ps1')
}
if ($SourceOnly) {
    $kind='Source'
    $files=@(
        '.clang-format'
        '.editorconfig'
        '.gitattributes'
        '.github/ISSUE_TEMPLATE/bug.md'
        '.github/PULL_REQUEST_TEMPLATE.md'
        '.gitignore'
        '.prettierrc.json'
        'CHANGELOG.md'
        'CONTRIBUTING.md'
        'GETTING_STARTED.md'
        '镜笺说明.txt'
        'JingJian-Web.txt'
        'LICENSE'
        'README.md'
        'README.en.md'
        'SECURITY.md'
        'THIRD_PARTY_NOTICES.md'
        'build.cmd'
        'build.ps1'
        'docs/cli.md'
        'docs/development.md'
        'docs/editor.png'
        'docs/editor-en.png'
        'docs/home.png'
        'docs/preview.png'
        'docs/validation.md'
        'licenses/Cross-Toolchain-NOTICE.txt'
        'licenses/Tabler-LICENSE.txt'
        'licenses/WebView2-LICENSE.txt'
        'licenses/WebView2-NOTICE.txt'
        'skills/jingjian/SKILL.md'
        'skills/jingjian/agents/openai.yaml'
        'skills/jingjian/references/plan-v1.schema.json'
        'skills/jingjian/references/protocol.md'
        'src/Assist.cs'
        'src/Brief.cs'
        'src/Cli.cs'
        'src/Color.cs'
        'src/ExportFormats.cs'
        'src/Files.cs'
        'src/Lut.cs'
        'src/Media.cs'
        'src/Language.cs'
        'src/Model.cs'
        'src/Pixels.cs'
        'src/Plan.cs'
        'src/Program.cs'
        'src/Render.cs'
        'src/Report.cs'
        'src/ScreenBank.cs'
        'src/Sequence.cs'
        'src/Storage.cs'
        'src/StudioAssist.cs'
        'src/assets/jingjian.ico'
        'src/native/Pixels.cpp'
        'src/native/compile.cmd'
        'src/ui/animated-mask.js'
        'src/ui/app.js'
        'src/ui/area.js'
        'src/ui/assistant.css'
        'src/ui/assistant.js'
        'src/ui/core.js'
        'src/ui/details.js'
        'src/ui/english.js'
        'src/ui/icons.js'
        'src/ui/index.html'
        'src/ui/keyframes.css'
        'src/ui/keyframes.js'
        'src/ui/language.js'
        'src/ui/library.js'
        'src/ui/logo.png'
        'src/ui/monitor.js'
        'src/ui/panels.css'
        'src/ui/panels.js'
        'src/ui/playback.js'
        'src/ui/previews.js'
        'src/ui/projects.js'
        'src/ui/reverse.js'
        'src/ui/skin.css'
        'src/ui/timeline.js'
        'src/ui/versions.js'
        'src/ui/workspace.css'
        'src/ui/workspace.js'
        'tests/SetupCheck.cs'
        'tests/Test-Media.ps1'
        'tests/Test-Window.ps1'
        'tests/WindowCheck.cs'
        'tests/test_assistant.py'
        'tests/test_exports.py'
        'tests/test_reverse.py'
        'tests/ui-smoke.cjs'
        'tests/window-smoke.txt'
        'tools/Brand.cs'
        'tools/Pack.ps1'
        'tools/Setup.cs'
        'vendor/WebView2/Microsoft.Web.WebView2.Core.dll'
        'vendor/WebView2/WebView2Loader.dll'
    )
} else {
    $kind='Windows-x64'
    $files=@(
        'Setup.exe'
        'app/镜笺.exe'
        'app/engine/jingjian-cli.exe'
        'app/engine/JingJianPixels.dll'
        'GETTING_STARTED.md'
        '镜笺说明.txt'
        'JingJian-Web.txt'
        'CHANGELOG.md'
        'LICENSE'
        'THIRD_PARTY_NOTICES.md'
        'licenses/Cross-Toolchain-NOTICE.txt'
        'licenses/Tabler-LICENSE.txt'
        'licenses/WebView2-LICENSE.txt'
        'licenses/WebView2-NOTICE.txt'
        'skills/jingjian/SKILL.md'
        'skills/jingjian/agents/openai.yaml'
        'skills/jingjian/references/plan-v1.schema.json'
        'skills/jingjian/references/protocol.md'
    )
}
if (($files | Sort-Object -Unique).Count -ne $files.Count) { throw '发布清单中有重复文件。' }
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
    if ($rel -match '(^[/\\]|[.][.]|:|[.]jjp$|[.]ai[.]json$)' -or $rel -like '*/JingJianData/*') {
        throw "发布清单包含不允许的路径 $rel"
    }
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
