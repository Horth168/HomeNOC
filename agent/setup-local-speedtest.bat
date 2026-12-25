@echo off
setlocal
cd /d "%~dp0"
title HomeNOC local speed test setup
set "ZIP_URL=https://install.speedtest.net/app/cli/ookla-speedtest-1.2.0-win64.zip"
set "EXE_SHA=c73c4ac2a7cdc48829fe0f9d7ec91ca41c8b434490d4eb3205aad69c7aa3b921"
echo.
echo  HomeNOC local speed test setup
echo  ------------------------------
echo  This uses Speedtest CLI by Ookla. It is free for personal, non-commercial use on your own PC.
echo  Read the terms first: https://www.speedtest.net/about/eula
echo.
if not exist tools mkdir tools
if exist tools\ready del tools\ready
if not exist tools\speedtest.exe (
  echo  Downloading from install.speedtest.net...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol='Tls12'; Invoke-WebRequest -UseBasicParsing $env:ZIP_URL -OutFile 'tools\ookla.zip'; Expand-Archive 'tools\ookla.zip' 'tools' -Force; Remove-Item 'tools\ookla.zip'" || goto fail
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "if ((Get-FileHash 'tools\speedtest.exe' -Algorithm SHA256).Hash -ne $env:EXE_SHA) { exit 1 }" || (echo  The tool is not the expected file, so it was not started. Delete agent\tools\speedtest.exe and run this again. & goto fail)
echo  The tool now asks you to accept Ookla's licence. If you agree, type YES and press Enter.
echo  It then runs one test, which can use several hundred MB.
echo.
tools\speedtest.exe || goto fail
echo ready> tools\ready
echo.
echo  Done. You can now run the local speed test in HomeNOC.
pause
exit /b 0
:fail
echo.
echo  Setup did not finish. The local speed test stays off.
pause
exit /b 1
