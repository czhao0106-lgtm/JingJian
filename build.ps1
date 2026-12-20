# Windows PowerShell 5.1 or PowerShell 7, x64. Builds offline.
[CmdletBinding()]
param(
    [string]$VisualStudio = '',
    [switch]$TestWindow,
    [switch]$TestSetup,
    [switch]$CheckJavaScript,
    [switch]$RebuildIcon
)
$ErrorActionPreference = 'Stop'
$previousVS = $env:JJ_VS
Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not $VisualStudio) {
        $finder = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
        if (-not (Test-Path -LiteralPath $finder)) {
            throw '找不到 vswhere.exe。请安装带 C++ 桌面开发及 .NET 桌面构建工具的 Visual Studio，或传入 -VisualStudio。'
        }
        $VisualStudio = & $finder -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 Microsoft.Component.MSBuild -property installationPath
        if (-not $VisualStudio) { throw '未找到带 MSBuild 和 x64 C++ 工具的 Visual Studio 实例。' }
    }
    $compiler = Join-Path $VisualStudio 'MSBuild\Current\Bin\Roslyn\csc.exe'
    if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) { throw '找不到 Roslyn C# 编译器，请安装 .NET 桌面构建工具。' }
    $env:JJ_VS = $VisualStudio
    $common = @('/nologo','/platform:x64','/unsafe','/langversion:latest','/optimize+','/codepage:65001',
                '/deterministic','/r:System.Web.Extensions.dll','/r:System.Drawing.dll','/r:System.IO.Compression.dll')
    foreach ($dir in @('build\engine','app\engine')) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }

    # Pin the two SDK files used by the x64 .NET Framework host.
    $sdk = @{
        'Microsoft.Web.WebView2.Core.dll' = 'FCC07F6B8DDB7C90915DBEAA2D959880BC52266DD49D7FAB082F9DA698F2BF0C'
        'WebView2Loader.dll' = 'BB5FDA5F2D3AAE5E0977AB28D8A8A00ACFD63D73748AAAC32DAF4FC6645B6677'
    }
    foreach ($name in $sdk.Keys) {
        $file = Join-Path 'vendor\WebView2' $name
        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $sdk[$name]) {
            throw "WebView2 SDK 文件不匹配，请检查 $file。"
        }
    }

    if ($RebuildIcon) {
        & $compiler @common /target:exe /out:build\Brand.exe tools\Brand.cs
        if ($LASTEXITCODE -ne 0) { throw '图标工具编译失败。' }
        Push-Location -LiteralPath src
        try {
            & '..\build\Brand.exe'
            if ($LASTEXITCODE -ne 0) { throw '图标生成失败。' }
        } finally { Pop-Location }
    }
    & '.\src\native\compile.cmd'
    if ($LASTEXITCODE -ne 0) { throw 'C++ 像素引擎编译失败。' }

    $shared = @('Language','Model','Sequence','Lut','Color','Pixels','Media','Render','Report','ExportFormats','Assist','Brief','Plan') |
        ForEach-Object { "src\$_.cs" }
    $schema = '/resource:skills\jingjian\references\plan-v1.schema.json,jingjian.plan-v1.schema.json'
    & $compiler @common @shared $schema 'src\Cli.cs' /target:exe /out:build\engine\jingjian-cli.exe
    if ($LASTEXITCODE -ne 0) { throw '命令行工具编译失败。' }

    if (-not $TestWindow) {
        foreach ($file in @('jingjian-cli.exe','JingJianPixels.dll')) {
            Copy-Item -LiteralPath (Join-Path 'build\engine' $file) -Destination 'app\engine' -Force
        }
    }
    $resources = @($schema)
    $ui = Get-ChildItem -LiteralPath src\ui -File | Sort-Object Name
    foreach ($file in $ui) {
        if ($file.Extension -notin @('.js','.css','.html','.png')) { continue }
        if ($CheckJavaScript -and $file.Extension -eq '.js') {
            & node.exe --check $file.FullName
            if ($LASTEXITCODE -ne 0) { throw "JavaScript 语法错误 $($file.Name)" }
        }
        $resources += "/resource:src\ui\$($file.Name),ui.$($file.Name)"
    }
    $embed = @(
        'build\engine\jingjian-cli.exe', 'build\engine\JingJianPixels.dll',
        'vendor\WebView2\Microsoft.Web.WebView2.Core.dll', 'vendor\WebView2\WebView2Loader.dll',
        'licenses\Tabler-LICENSE.txt', 'licenses\WebView2-LICENSE.txt', 'licenses\WebView2-NOTICE.txt',
        'licenses\Cross-Toolchain-NOTICE.txt', 'LICENSE'
    )
    foreach ($file in $embed) {
        $resources += "/resource:$file,bin.$([IO.Path]::GetFileName($file))"
    }
    $desktop = @('/target:winexe','/win32icon:src\assets\jingjian.ico','/r:System.Windows.Forms.dll',
              '/r:vendor\WebView2\Microsoft.Web.WebView2.Core.dll',
              'src\Program.cs','src\Files.cs','src\Storage.cs','src\ScreenBank.cs','src\StudioAssist.cs')
    $exe = 'app\镜笺.exe'
    if ($TestWindow) {
        $desktop += @('/define:QA','tests\WindowCheck.cs')
        $exe = 'build\WindowCheck.exe'
    }
    & $compiler @common @shared @desktop @resources "/out:$exe"
    if ($LASTEXITCODE -ne 0) { throw '桌面程序编译失败。如果程序正在运行，请退出后再试。' }
    if (-not $TestWindow) {
        & $compiler @common /target:winexe /win32icon:src\assets\jingjian.ico /r:System.Windows.Forms.dll src\Language.cs tools\Setup.cs /out:Setup.exe
        if ($LASTEXITCODE -ne 0) { throw '安装器编译失败。' }
        if ($TestSetup) {
            & $compiler @common /target:exe /r:System.Windows.Forms.dll src\Language.cs tools\Setup.cs tests\SetupCheck.cs /main:JingJian.Setup.SetupCheck /out:build\SetupCheck.exe
            if ($LASTEXITCODE -ne 0) { throw '安装器测试编译失败。' }
            & '.\build\SetupCheck.exe'
            if ($LASTEXITCODE -ne 0) { throw '安装器测试失败。' }
        }
    }
    Get-Item -LiteralPath $exe | Select-Object FullName,Length,LastWriteTime
} finally {
    $env:JJ_VS = $previousVS
    Pop-Location
}
