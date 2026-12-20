@echo off
setlocal
pushd "%~dp0"
set "JJ_PS=powershell.exe"
where pwsh.exe >nul 2>nul
if not errorlevel 1 set "JJ_PS=pwsh.exe"
"%JJ_PS%" -NoProfile -File ".\build.ps1" %*
set "RESULT=%ERRORLEVEL%"
popd
if not "%RESULT%"=="0" (
    echo Build failed. Check the output above. If local scripts are disabled,
    echo use a trusted checkout with PowerShell 7 and the build instructions in README.md.
    pause
)
exit /b %RESULT%
