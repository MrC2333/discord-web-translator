@echo off
setlocal

rem ============================================================
rem  Discord / Telegram / Fluxer Translator - enable auto update
rem
rem  Creates a Startup shortcut (no admin needed) that checks
rem  GitHub for a new release and overwrites the extension folder
rem  at every logon.
rem
rem  Usage:
rem    install-autoupdate.bat                   auto-detect folder
rem    install-autoupdate.bat "D:\path\to\ext"   explicit folder
rem    install-autoupdate.bat --remove          unregister
rem ============================================================

set "PS1=%~dp0tools\install-autoupdate.ps1"

if not exist "%PS1%" (
  echo  [ERROR] install-autoupdate.ps1 not found:
  echo  %PS1%
  pause
  exit /b 1
)

if /i "%~1"=="--remove" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" -Remove
  pause
  exit /b 0
)

if "%~1"=="" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%"
  set "RC=%ERRORLEVEL%"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" -ExtDir "%~1"
  set "RC=%ERRORLEVEL%"
)

echo.
if not "%RC%"=="0" (
  echo  [FAILED] exit code %RC%
  echo  If it says "Access denied", right-click this file and choose
  echo  "Run as administrator", or run this in PowerShell:
  echo    powershell -ExecutionPolicy Bypass -File "%PS1%"
)

pause
exit /b %RC%
