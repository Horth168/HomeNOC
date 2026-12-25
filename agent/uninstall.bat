@echo off
setlocal
cd /d "%~dp0"
call "%~dp0stop.bat"
if not defined HOMENOC_STARTUP_DIR set "HOMENOC_STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
if exist "%HOMENOC_STARTUP_DIR%\HomeNOC Agent.lnk" del "%HOMENOC_STARTUP_DIR%\HomeNOC Agent.lnk"
echo Automatic start removed.
if defined HOMENOC_UNATTENDED exit /b 0
set /p ANSWER=Also delete this PC's settings, passwords, pairing and unsent data? (y/N) 
if /i "%ANSWER%"=="y" (
  if exist data rmdir /s /q data
  if exist .env del .env
  echo Deleted. Remove the agent in the dashboard too: Monitoring Agent, Revoke.
) else echo Settings kept.
pause
