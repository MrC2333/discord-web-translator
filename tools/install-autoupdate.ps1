# Discord / Telegram / Fluxer Translator - enable auto update
# Installs a startup shortcut (no admin rights needed) that runs the
# updater at every logon. More reliable than a scheduled task because
# it lives in the user's own Startup folder.

param(
  [string]$ExtDir = '',
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$Script = Join-Path $PSScriptRoot 'auto-update.ps1'
$StartupDir = [Environment]::GetFolderPath('Startup')
$ShortcutPath = Join-Path $StartupDir 'DXT-Translator-AutoUpdate.lnk'

if ($Remove) {
  if (Test-Path $ShortcutPath) {
    Remove-Item -LiteralPath $ShortcutPath -Force
    Write-Host "Removed: $ShortcutPath"
  } else {
    Write-Host 'Auto update is not installed.'
  }
  # Also clean up a scheduled task if one was created previously
  $task = Get-ScheduledTask -TaskName 'DXT-Translator-AutoUpdate' -ErrorAction SilentlyContinue
  if ($task) {
    Unregister-ScheduledTask -TaskName 'DXT-Translator-AutoUpdate' -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host 'Removed scheduled task as well.'
  }
  exit 0
}

if (-not (Test-Path $Script)) {
  Write-Host "[ERROR] auto-update.ps1 not found: $Script"
  exit 1
}

if (-not $ExtDir) {
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA 'discord-translator'),
    (Join-Path $env:USERPROFILE 'discord-translator'),
    'D:\deepseek-harness\default-workspace\discord-translator'
  )
  foreach ($c in $candidates) {
    if (Test-Path (Join-Path $c 'manifest.json')) { $ExtDir = $c; break }
  }
}

if (-not $ExtDir) {
  Write-Host ''
  Write-Host 'Could not detect the extension folder.'
  $ExtDir = Read-Host 'Enter the extension folder path'
}

if (-not (Test-Path (Join-Path $ExtDir 'manifest.json'))) {
  Write-Host "[ERROR] $ExtDir does not contain manifest.json"
  exit 1
}

# Create the shortcut with hidden window and the folder baked in
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($ShortcutPath)
$lnk.TargetPath = 'powershell.exe'
$lnk.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -ExtDir "{1}" -Quiet' -f $Script, $ExtDir
$lnk.WorkingDirectory = Split-Path $Script -Parent
$lnk.WindowStyle = 7   # minimized
$lnk.Description = 'Check GitHub for a new translator release and update the extension.'
$lnk.Save()

Write-Host ''
Write-Host 'Auto update enabled.'
Write-Host ''
Write-Host "  Startup shortcut : $ShortcutPath"
Write-Host "  Extension folder : $ExtDir"
Write-Host "  Log file         : $env:LOCALAPPDATA\dxt-updater\update.log"
Write-Host ''
Write-Host 'At every logon it checks GitHub and overwrites the extension files.'
Write-Host 'You only need to click "Reload" on chrome://extensions afterwards.'
Write-Host ''
Write-Host 'Remove with: install-autoupdate.bat --remove'
Write-Host ''

$run = Read-Host 'Run an update check now? (Y/n)'
if ($run -ne 'n') {
  & powershell -NoProfile -ExecutionPolicy Bypass -File $Script -ExtDir $ExtDir
}
