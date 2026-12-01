# Discord / Telegram / Fluxer Translator - background auto updater
# Checks the latest GitHub release and overwrites the extension folder.
# Designed to run silently from Task Scheduler at logon.

param(
  [string]$ExtDir = '',
  [switch]$Quiet,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$Repo = 'MrC2333/discord-web-translator'
$ApiUrl = "https://api.github.com/repos/$Repo/releases/latest"
$LogDir = Join-Path $env:LOCALAPPDATA 'dxt-updater'
$LogFile = Join-Path $LogDir 'update.log'

function Write-Log([string]$msg) {
  if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Force -Path $LogDir | Out-Null }
  $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
  if (-not $Quiet) { Write-Host $msg }
}

function Find-ExtensionDir {
  $candidates = @(
    $ExtDir,
    (Join-Path $env:LOCALAPPDATA 'discord-translator'),
    (Join-Path $env:USERPROFILE 'discord-translator'),
    'D:\deepseek-harness\default-workspace\discord-translator'
  ) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'manifest.json')) }
  if ($candidates.Count -gt 0) { return $candidates[0] }

  # Fall back: scan common roots one level deep
  $roots = @($env:LOCALAPPDATA, $env:USERPROFILE, 'D:\', 'C:\')
  foreach ($root in $roots) {
    if (-not (Test-Path $root)) { continue }
    $hit = Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
      Where-Object { Test-Path (Join-Path $_.FullName 'manifest.json') } |
      Select-Object -First 1
    if ($hit) { return $hit.FullName }
  }
  return $null
}

function Get-LocalVersion([string]$dir) {
  try {
    $m = Get-Content -LiteralPath (Join-Path $dir 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    return [string]$m.version
  } catch { return '' }
}

function Compare-Version([string]$a, [string]$b) {
  # returns 1 if a > b, 0 if equal, -1 if a < b
  $pa = ($a -replace '^v', '').Split('.') | ForEach-Object { [int]($_ -replace '\D', '') }
  $pb = ($b -replace '^v', '').Split('.') | ForEach-Object { [int]($_ -replace '\D', '') }
  $len = [Math]::Max($pa.Count, $pb.Count)
  for ($i = 0; $i -lt $len; $i++) {
    $x = if ($i -lt $pa.Count) { $pa[$i] } else { 0 }
    $y = if ($i -lt $pb.Count) { $pb[$i] } else { 0 }
    if ($x -gt $y) { return 1 }
    if ($x -lt $y) { return -1 }
  }
  return 0
}

function Show-Balloon([string]$title, [string]$text) {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    $n = New-Object System.Windows.Forms.NotifyIcon
    $n.Icon = [System.Drawing.SystemIcons]::Information
    $n.Visible = $true
    $n.ShowBalloonTip(8000, $title, $text, [System.Windows.Forms.ToolTipIcon]::Info)
    Start-Sleep -Seconds 6
    $n.Dispose()
  } catch { }
}

try {
  $dir = Find-ExtensionDir
  if (-not $dir) {
    Write-Log 'ERROR: extension folder not found. Run install-autoupdate.bat with the correct path.'
    exit 1
  }
  Write-Log "Extension dir: $dir"

  $local = Get-LocalVersion $dir
  Write-Log "Local version: $local"

  $headers = @{ 'User-Agent' = 'dxt-auto-updater'; 'Accept' = 'application/vnd.github+json' }
  $latest = ''
  $zipUrl = ''
  try {
    $rel = Invoke-RestMethod -Uri $ApiUrl -Headers $headers -TimeoutSec 20
    $latest = ([string]$rel.tag_name) -replace '^v', ''
    $asset = $rel.assets | Where-Object { $_.name -like '*.zip' } | Select-Object -First 1
    if ($asset) { $zipUrl = $asset.browser_download_url }
  } catch {
    Write-Log "GitHub API failed ($($_.Exception.Message)); falling back to the releases page."
  }

  if (-not $latest) {
    # Fallback: read the latest tag from the releases page (no API quota, no 403)
    try {
      $page = Invoke-WebRequest -Uri "https://github.com/$Repo/releases/latest" -Headers @{ 'User-Agent' = 'Mozilla/5.0' } -TimeoutSec 20 -MaximumRedirection 10
      if ($page.BaseResponse.ResponseUri) {
        $m = [regex]::Match($page.BaseResponse.ResponseUri.AbsoluteUri, '/releases/tag/v?([\d.]+)')
        if ($m.Success) { $latest = $m.Groups[1].Value }
      }
      if (-not $latest) {
        $m2 = [regex]::Match($page.Content, '/releases/tag/v?([\d.]+)')
        if ($m2.Success) { $latest = $m2.Groups[1].Value }
      }
    } catch {
      Write-Log "ERROR: could not read the releases page - $($_.Exception.Message)"
      exit 1
    }
  }

  if (-not $latest) {
    Write-Log 'ERROR: could not determine the latest version.'
    exit 1
  }

  if (-not $zipUrl) {
    $zipUrl = "https://github.com/$Repo/releases/download/v$latest/discord-translator-$latest.zip"
  }

  Write-Log "Latest version: $latest"
  Write-Log "Zip: $zipUrl"

  if (-not $Force -and (Compare-Version $latest $local) -le 0) {
    Write-Log 'Already up to date.'
    exit 0
  }

  $tmp = Join-Path $env:TEMP ("dxt-auto-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $zip = Join-Path $tmp 'pkg.zip'

  Write-Log "Downloading $zipUrl..."
  Invoke-WebRequest -Uri $zipUrl -OutFile $zip -Headers @{ 'User-Agent' = 'dxt-auto-updater' } -TimeoutSec 180

  Write-Log 'Extracting...'
  Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force

  $src = $tmp
  if (-not (Test-Path (Join-Path $src 'manifest.json'))) {
    $inner = Get-ChildItem -LiteralPath $tmp -Directory | Where-Object {
      Test-Path (Join-Path $_.FullName 'manifest.json')
    } | Select-Object -First 1
    if ($inner) { $src = $inner.FullName }
  }
  if (-not (Test-Path (Join-Path $src 'manifest.json'))) {
    Write-Log 'ERROR: manifest.json not found in the package.'
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    exit 1
  }

  # Back up the current manifest so we can restore on failure
  $bak = Join-Path $tmp 'manifest.bak'
  Copy-Item -LiteralPath (Join-Path $dir 'manifest.json') -Destination $bak -Force

  try {
    Write-Log 'Copying files...'
    foreach ($f in @('manifest.json', 'package.json', 'README.md', 'README.en.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'LICENSE', 'update.bat')) {
      $p = Join-Path $src $f
      if (Test-Path $p) { Copy-Item -LiteralPath $p -Destination (Join-Path $dir $f) -Force }
    }
    foreach ($d in @('background', 'content', 'popup', 'options', 'shared', 'icons')) {
      $p = Join-Path $src $d
      if (Test-Path $p) {
        $target = Join-Path $dir $d
        if (-not (Test-Path $target)) { New-Item -ItemType Directory -Force -Path $target | Out-Null }
        # Copy the *contents* of the source folder, otherwise Copy-Item -Recurse
        # nests it as content/content when the target already exists.
        Get-ChildItem -LiteralPath $p -Force | ForEach-Object {
          Copy-Item -LiteralPath $_.FullName -Destination $target -Recurse -Force
        }
      }
    }
    $now = Get-LocalVersion $dir
    Write-Log "Updated to $now"
    Show-Balloon 'Translator updated' "v$now is installed. Reload the extension on chrome://extensions."
  } catch {
    Write-Log "ERROR during copy - $($_.Exception.Message); restoring manifest"
    Copy-Item -LiteralPath $bak -Destination (Join-Path $dir 'manifest.json') -Force
    exit 1
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }

  exit 0
} catch {
  Write-Log "FATAL: $($_.Exception.Message)"
  exit 1
}
