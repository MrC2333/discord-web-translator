@echo off
setlocal enabledelayedexpansion

rem ============================================================
rem  Discord / Telegram / Fluxer Translator - one-click update
rem
rem  Usage:
rem    1. Unzip the downloaded package anywhere
rem    2. Double-click update.bat in that folder
rem    3. The script copies files into the extension folder
rem    4. Click "Reload" on the extensions page
rem
rem  If the extension lives elsewhere, pass its path:
rem    update.bat "D:\path\to\discord-translator"
rem ============================================================

set "SRC=%~dp0"
set "DEST=%~1"

if not "%DEST%"=="" goto haveDest

if exist "%LOCALAPPDATA%\discord-translator\manifest.json" set "DEST=%LOCALAPPDATA%\discord-translator"
if not "%DEST%"=="" goto haveDest
if exist "%USERPROFILE%\discord-translator\manifest.json" set "DEST=%USERPROFILE%\discord-translator"
if not "%DEST%"=="" goto haveDest
if exist "D:\deepseek-harness\default-workspace\discord-translator\manifest.json" set "DEST=D:\deepseek-harness\default-workspace\discord-translator"

:haveDest
if not "%DEST%"=="" goto checkDest

echo.
echo  Could not find the extension folder automatically.
echo.
set /p DEST=Enter the extension folder path: 

:checkDest
if exist "%DEST%\manifest.json" goto copy
echo.
echo  [ERROR] "%DEST%" does not contain manifest.json.
echo.
pause
exit /b 1

:copy
echo.
echo  Source: %SRC%
echo  Target: %DEST%
echo.
echo  Copying files...
echo.

for %%F in (manifest.json package.json README.md README.en.md CHANGELOG.md CONTRIBUTING.md LICENSE update.bat) do (
  if exist "%SRC%%%F" copy /Y "%SRC%%%F" "%DEST%\%%F" >nul
)

for %%D in (background content popup options shared icons) do (
  if exist "%SRC%%%D" xcopy /E /I /Y /Q "%SRC%%%D" "%DEST%\%%D" >nul
)

echo  Done.
echo.
echo  Last step: open chrome://extensions (or edge://extensions)
echo  and click "Reload" on the translator extension.
echo.
set /p OPENPAGE="Open the extensions page now? (Y/n): "
if /i "%OPENPAGE%"=="n" goto end
start "" "chrome://extensions"

:end
echo.
pause
