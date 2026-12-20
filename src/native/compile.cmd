@echo off
setlocal
if "%JJ_VS%"=="" exit /b 1
call "%JJ_VS%\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
pushd "%~dp0..\.."
cl.exe /nologo /O2 /fp:fast /utf-8 /MT /LD /EHsc /std:c++17 /DNOMINMAX src\native\Pixels.cpp /Fo"build\Pixels.obj" /link /BREPRO /OUT:"build\engine\JingJianPixels.dll" /IMPLIB:"build\Pixels.lib" /NOLOGO
set "RESULT=%ERRORLEVEL%"
popd
exit /b %RESULT%
