# Discord / Telegram / Fluxer Translator - enable auto update
#
# Creates a Startup shortcut (no admin rights needed) that runs the updater at
# every logon. Also registers a backup Scheduled Task when the system allows it.
# The shortcut is the primary mechanism: it lives in the user's own Startup
# folder, so it never needs elevation.
#
# Usage:
#   install-autoupdate.ps1                       auto-detect the extension folder
#   install-autoupdate.ps1 -ExtDir "D:\path"     explicit folder
#   install-autoupdate.ps1 -Remove               unregister everything
#   install-autoupdate.ps1 -RunNow               only run one update pass

param(
  [string]$ExtDir = '',
  [switch]$Remove,
  [switch]$RunNow
)

$ErrorActionPreference = 'Stop'
$Script = Join-Path $PSScriptRoot 'auto-update.ps1'
$StartupDir = [Environment]::GetFolderPath('Startup')
$ShortcutPath = Join-Path $StartupDir 'DXT-Translator-AutoUpdate.lnk'

function Resolve-ExtDir {
  param([string]$given)
  if ($given -and (Test-Path (Join-Path $given 'manifest.json'))) { return $given }
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA 'discord-translator'),
    (Join-Path $env:USERPROFILE 'discord-translator')
  )
  foreach ($c in $candidates) {
    if (Test-Path (Join-Path $c 'manifest.json')) { return $c }
  }
  return $null
}

if ($Remove) {
  if (Test-Path $ShortcutPath) {
    Remove-Item -LiteralPath $ShortcutPath -Force
    Write-Host "Removed shortcut: $ShortcutPath"
  } else {
    Write-Host 'Startup shortcut not found.'
  }
  $task = Get-ScheduledTask -TaskName 'DXT-Translator-AutoUpdate' -ErrorAction SilentlyContinue
  if ($task) {
    Unregister-ScheduledTask -TaskName 'DXT-Translator-AutoUpdate' -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host 'Removed the scheduled task as well.'
  }
  exit 0
}

if (-not (Test-Path $Script)) {
  Write-Host "[ERROR] auto-update.ps1 not found: $Script"
  exit 1
}

if (-not $ExtDir) {
  $ExtDir = Resolve-ExtDir ''
}
if (-not $ExtDir) {
  Write-Host ''
  Write-Host 'Could not detect the extension folder automatically.'
  Write-Host 'Paste the folder that contains manifest.json (drag it here and press Enter):'
  $ExtDir = (Read-Host 'Path').Trim('"', ' ')
}
if (-not (Test-Path (Join-Path $ExtDir 'manifest.json'))) {
  Write-Host "[ERROR] $ExtDir does not contain manifest.json"
  exit 1
}

if ($RunNow) {
  & powershell -NoProfile -ExecutionPolicy Bypass -File $Script -ExtDir $ExtDir -Force
  exit $LASTEXITCODE
}

# 1) Startup shortcut (primary, never needs admin)
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($ShortcutPath)
$lnk.TargetPath = 'powershell.exe'
$lnk.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -ExtDir "{1}" -Quiet' -f $Script, $ExtDir
$lnk.WorkingDirectory = Split-Path $Script -Parent
$lnk.WindowStyle = 7   # minimized
$lnk.Description = 'Check GitHub for a new translator release and update the extension.'
try {
  $lnk.Save()
  Write-Host "Startup shortcut created: $ShortcutPath"
} catch {
  Write-Host "[WARN] Could not write the shortcut: $($_.Exception.Message)"
  Write-Host '       Falling back to a per-user scheduled task.'
}

# 2) Scheduled task as a backup (per-user, works when the shortcut is blocked)
$registered = $false
try {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -ExtDir "{1}" -Quiet' -f $Script, $ExtDir)
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopOnIdleEnd `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" `
    -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName 'DXT-Translator-AutoUpdate' -Action $action `
    -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  $registered = $true
  Write-Host 'Backup scheduled task registered.'
} catch {
  Write-Host "[INFO] Scheduled task not registered ($($_.Exception.Message)); the Startup shortcut is enough."
}

if (-not (Test-Path $ShortcutPath) -and -not $registered) {
  Write-Host ''
  Write-Host '[ERROR] Neither the Startup shortcut nor the scheduled task could be created.'
  Write-Host '        Try running this file as Administrator:'
  Write-Host "        powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -ExtDir `"$ExtDir`""
  exit 1
}

Write-Host ''
Write-Host 'Auto update enabled.'
Write-Host ''
Write-Host "  Startup shortcut : $(if (Test-Path $ShortcutPath) { $ShortcutPath } else { '(not created)' })"
Write-Host "  Scheduled task   : $(if ($registered) { 'registered' } else { '(not created)' })"
Write-Host "  Extension folder : $ExtDir"
Write-Host "  Log file         : $env:LOCALAPPDATA\dxt-updater\update.log"
Write-Host ''
Write-Host 'At every logon it checks GitHub and overwrites the extension files.'
Write-Host 'After an update, reload the extension on chrome://extensions if it still shows the old version.'
Write-Host ''
Write-Host 'Remove with: install-autoupdate.bat --remove'
Write-Host ''

$run = Read-Host 'Run an update check now? (Y/n)'
if ($run -ne 'n' -and $run -ne 'N') {
  & powershell -NoProfile -ExecutionPolicy Bypass -File $Script -ExtDir $ExtDir
}
