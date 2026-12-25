@echo off
cd /d "%~dp0"
if not exist dist\index.js (echo Run install.bat first. & exit /b 1)
if not exist data\identity.json (echo This PC is not paired yet. Run install.bat first. & exit /b 1)
start "" wscript.exe "%~dp0run-hidden.vbs"
echo HomeNOC agent started in the background. Log: %~dp0data\logs\agent.log
