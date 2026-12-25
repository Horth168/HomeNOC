@echo off
setlocal
cd /d "%~dp0"
title HomeNOC agent setup
echo.
echo  HomeNOC agent setup
echo  -------------------
where node >nul 2>nul || (echo  Node.js was not found. Install the LTS version from https://nodejs.org and run this again. & goto fail)
node -e "process.exit(+process.versions.node.split('.')[0]>=22?0:1)" || (echo  Node.js 22 or newer is required. Update it from https://nodejs.org & goto fail)

if exist data\agent.pid call "%~dp0stop.bat"
echo  [1/4] Installing components...
pushd ..
call npm ci --no-audit --no-fund -w agent --include-workspace-root || (popd & goto fail)
echo  [2/4] Building...
call npm run build -w agent || (popd & goto fail)
popd

if not exist .env copy .env.example .env >nul
if not exist data mkdir data
rem Only this Windows account (and the system) may read the passwords and the pairing token.
icacls .env /inheritance:r /grant:r "%USERDOMAIN%\%USERNAME%:F" "*S-1-5-18:F" >nul || echo  Warning: could not restrict access to .env
icacls data /inheritance:r /grant:r "%USERDOMAIN%\%USERNAME%:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" >nul || echo  Warning: could not restrict access to the data folder

echo  [3/4] Settings
if not defined HOMENOC_UNATTENDED (
  echo        Notepad will open. Fill in the values, save, and close it.
  notepad .env
)
echo  Testing your devices...
node dist\index.js check
if exist data\identity.json (
  echo  This PC is already paired.
) else (
  if not defined HOMENOC_UNATTENDED node dist\index.js pair || goto fail
)

echo  [4/4] Automatic start
if not defined HOMENOC_STARTUP_DIR set "HOMENOC_STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $env:HOMENOC_STARTUP_DIR 'HomeNOC Agent.lnk')); $s.TargetPath='wscript.exe'; $s.Arguments='\"'+(Join-Path (Get-Location) 'run-hidden.vbs')+'\"'; $s.WorkingDirectory=(Get-Location).Path; $s.Save()" || goto fail
echo        The agent will start when you sign in to Windows.
if not defined HOMENOC_UNATTENDED call "%~dp0start.bat"
echo.
echo  Done.
if not defined HOMENOC_UNATTENDED pause
exit /b 0
:fail
echo.
echo  Setup did not finish. Nothing is running.
if not defined HOMENOC_UNATTENDED pause
exit /b 1
