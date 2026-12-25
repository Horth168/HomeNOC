@echo off
setlocal
cd /d "%~dp0"
title HomeNOC agent for Raspberry Pi
echo.
echo  HomeNOC agent for Raspberry Pi
echo  ------------------------------
echo  This copies the agent, your settings (.env) and certificates to your Raspberry Pi and installs it there.
echo  You type the Raspberry Pi password yourself. It is not saved.
echo.
if not exist .env (echo  The settings file .env is missing. Run install.bat first. & goto fail)
if not exist certs mkdir certs
set "SSHDIR=%SystemRoot%\System32\OpenSSH"
if not exist "%SSHDIR%\ssh.exe" (echo  Windows' OpenSSH client is missing. Add it in Settings, Apps, Optional features. & goto fail)
set "PI_HOST="
rem The address used last time. This file stays on this PC.
if exist .env.pi set /p PI_HOST=<.env.pi
set "PI_USER="
set /p PI_HOST= Address of the Raspberry Pi [%PI_HOST%]: 
set /p PI_USER= User name on the Raspberry Pi (often pi): 
if not defined PI_HOST (echo  An address is needed. & goto fail)
if not defined PI_USER (echo  A user name is needed. & goto fail)
rem The answers go to ssh as they are, so only plain names and addresses pass.
node -e "const [h,u]=[process.env.PI_HOST,process.env.PI_USER];process.exit(/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(h)&&/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(u)?0:1)" || (echo  That address or user name has characters that are not allowed. & goto fail)
>.env.pi echo %PI_HOST%

echo.
echo  [1/3] Packing...
node pi\pack.mjs || goto fail
echo.
echo  [2/3] Copying. The first time, ssh asks whether to trust this Raspberry Pi: type yes. Then type its password.
"%SystemRoot%\System32\tar.exe" -cf - .env certs -C pi\out app install.sh uninstall.sh setup-local-speedtest.sh homenoc-agent.service | "%SSHDIR%\ssh.exe" "%PI_USER%@%PI_HOST%" "umask 077 && rm -rf ~/homenoc-setup && mkdir ~/homenoc-setup && tar -xf - -C ~/homenoc-setup" || goto copied
echo.
echo  [3/3] Installing. Type the password again if asked, and have a pairing code from the app ready.
"%SSHDIR%\ssh.exe" -t "%PI_USER%@%PI_HOST%" "sudo bash ~/homenoc-setup/install.sh; r=$?; rm -rf ~/homenoc-setup; exit $r" || goto copied
echo.
echo  Finished. Check in the app that the Raspberry Pi is online.
pause
exit /b 0
:copied
echo.
echo  If the connection was lost, your settings may still be on the Raspberry Pi. Run this file again,
echo  or delete them there with: rm -rf ~/homenoc-setup
:fail
echo.
echo  Setup did not finish.
pause
exit /b 1
