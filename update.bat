@echo off
setlocal enabledelayedexpansion

rem ============================================================
rem  Discord / Telegram / Fluxer Translator - one-click update
rem
rem  Usage (pick one):
rem    A. Put update.bat next to the extracted files, double-click it
rem    B. Put update.bat anywhere and double-click it - it looks for
rem       discord-translator-*.zip in your Downloads folder, extracts
rem       it and copies the files over
rem    C. Pass the extension folder as an argument:
rem       update.bat "D:\path\to\discord-translator"
rem ============================================================

set "SRC=%~dp0"
set "DEST=%~1"
set "WORK=%TEMP%\dxt-update-%RANDOM%"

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
if exist "%DEST%\manifest.json" goto locateSource
echo.
echo  [ERROR] "%DEST%" does not contain manifest.json.
echo.
pause
exit /b 1

:locateSource
if exist "%SRC%manifest.json" goto copy

echo.
echo  No manifest.json next to this script - looking for a downloaded zip...
echo.

set "ZIP="
if exist "%USERPROFILE%\Downloads" (
  for /f "delims=" %%Z in ('dir /b /o-d "%USERPROFILE%\Downloads\discord-translator-*.zip" 2^>nul') do (
    if "!ZIP!"=="" set "ZIP=%USERPROFILE%\Downloads\%%Z"
  )
)

if "%ZIP%"=="" (
  echo  No discord-translator-*.zip found in Downloads.
  echo.
  set /p ZIP=Enter the full path to the downloaded zip: 
)

if not exist "%ZIP%" (
  echo.
  echo  [ERROR] Zip not found: "%ZIP%"
  echo.
  pause
  exit /b 1
)

echo  Extracting: %ZIP%
mkdir "%WORK%" 2>nul
powershell -NoProfile -Command "Expand-Archive -LiteralPath '%ZIP%' -DestinationPath '%WORK%' -Force" 2>nul

if exist "%WORK%\manifest.json" (
  set "SRC=%WORK%\"
) else (
  for /d %%D in ("%WORK%\*") do (
    if exist "%%D\manifest.json" set "SRC=%%D\"
  )
)

if not exist "%SRC%manifest.json" (
  echo.
  echo  [ERROR] Could not find manifest.json inside the zip.
  echo.
  pause
  exit /b 1
)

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

if exist "%WORK%" rmdir /S /Q "%WORK%" 2>nul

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
