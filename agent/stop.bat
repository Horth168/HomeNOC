@echo off
setlocal
cd /d "%~dp0"
if not exist data (echo The agent is not running. & exit /b 0)
rem Written even without a running agent: it may be waiting to restart after a crash.
echo stop> data\stop
if not exist data\agent.pid (echo The agent is not running. & exit /b 0)
echo Stopping the agent (it finishes the current check first)...
for /l %%i in (1,1,60) do (
  if not exist data\agent.pid (echo Stopped. & exit /b 0)
  ping -n 2 127.0.0.1 >nul
)
echo It did not stop within a minute. See data\logs\agent.log
exit /b 1
