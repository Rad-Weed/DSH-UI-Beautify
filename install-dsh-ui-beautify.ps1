# Portable installer for DSH UI Beautify (works even when DSH's bundled pnpm is missing).
# Pure ASCII for Windows PowerShell 5.1 safety.
# Usage:
#   powershell -ExecutionPolicy Bypass -File .\install-dsh-ui-beautify.ps1
#   powershell -ExecutionPolicy Bypass -File .\install-dsh-ui-beautify.ps1 -Uninstall
#   powershell -ExecutionPolicy Bypass -File .\install-dsh-ui-beautify.ps1 -DryRun
param(
  [string]$ProfileDir = '',
  [switch]$Uninstall,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$packageName = 'dsh-ui-beautify'
$packageDir = $PSScriptRoot
$packageJson = Join-Path $packageDir 'package.json'
if (-not (Test-Path -LiteralPath $packageJson)) { throw ('Not a package directory: ' + $packageDir) }

if (-not $ProfileDir) {
  $dshHome = if ($env:DSH_HOME -and $env:DSH_HOME.Trim()) { $env:DSH_HOME.Trim() } else { Join-Path $env:USERPROFILE '.dsh' }
  $ProfileDir = Join-Path $dshHome 'profiles\desktop'
}
$profilePackage = Join-Path $ProfileDir 'package.json'
$profileLock = Join-Path $ProfileDir 'package.json.lock'
$nodeModules = Join-Path $ProfileDir 'node_modules'
$linkPath = Join-Path $nodeModules $packageName

if (-not (Test-Path -LiteralPath $profilePackage)) { throw ('DSH desktop profile not found: ' + $ProfileDir) }

function Acquire-ProfileLock {
  if ($DryRun) { return $null }
  $deadline = (Get-Date).AddSeconds(10)
  while ($true) {
    try {
      $fs = [IO.File]::Open($profileLock, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
      $bytes = [Text.Encoding]::UTF8.GetBytes(('pid=' + $PID + "`r`n"))
      $fs.Write($bytes, 0, $bytes.Length)
      $fs.Flush()
      return $fs
    } catch {
      if ((Get-Date) -ge $deadline) {
        throw ('Timed out waiting for profile lock (close DSH or remove stale lock): ' + $profileLock)
      }
      Start-Sleep -Milliseconds 150
    }
  }
}

function Release-ProfileLock($lockStream) {
  if ($null -ne $lockStream) {
    try { $lockStream.Dispose() } catch {}
    if (Test-Path -LiteralPath $profileLock) {
      Remove-Item -LiteralPath $profileLock -Force -ErrorAction SilentlyContinue
    }
  }
}

function Read-Profile {
  $raw = [IO.File]::ReadAllText($profilePackage, [Text.Encoding]::UTF8)
  if (-not $raw.Trim()) { throw ('Empty profile package.json: ' + $profilePackage) }
  return ($raw | ConvertFrom-Json)
}

function Write-Profile($doc) {
  $json = $doc | ConvertTo-Json -Depth 100
  if ($DryRun) { Write-Host '[DryRun] would atomically update package.json'; return }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  Copy-Item -LiteralPath $profilePackage -Destination ($profilePackage + '.bak-' + $stamp) -Force
  $tmpPath = $profilePackage + '.tmp-' + $PID + '-' + $stamp
  try {
    [IO.File]::WriteAllText($tmpPath, $json + "`r`n", (New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tmpPath -Destination $profilePackage -Force
  } catch {
    if (Test-Path -LiteralPath $tmpPath) { Remove-Item -LiteralPath $tmpPath -Force -ErrorAction SilentlyContinue }
    throw
  }
}

function Get-LinkTarget($path) {
  $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
  if (-not $item) { return $null }
  if (-not $item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) { return '[real-directory]' }
  return [string]($item.Target | Select-Object -First 1)
}

function New-PackageLink {
  if (Test-Path -LiteralPath $linkPath) {
    $target = Get-LinkTarget $linkPath
    if ($target -eq '[real-directory]') { throw ('Existing real directory is not a link: ' + $linkPath) }
    if ($DryRun) { Write-Host ('[DryRun] would replace link: ' + $target); return }
    # Remove only the junction/reparse point, never recurse into its target.
    cmd.exe /c rmdir "$linkPath" | Out-Null
    if (Test-Path -LiteralPath $linkPath) { Remove-Item -LiteralPath $linkPath -Force -ErrorAction SilentlyContinue }
  }
  if ($DryRun) { Write-Host ('[DryRun] would create junction: ' + $linkPath + ' -> ' + $packageDir); return }
  New-Item -ItemType Directory -Force -Path $nodeModules | Out-Null
  cmd.exe /c mklink /J "$linkPath" "$packageDir" | Out-Null
  if (-not (Test-Path -LiteralPath (Join-Path $linkPath 'package.json'))) { throw ('Failed to create package link: ' + $linkPath) }
}

$lockHandle = Acquire-ProfileLock
try {
  if ($Uninstall) {
    $doc = Read-Profile
    if ($doc.PSObject.Properties.Name -contains 'dependencies' -and $doc.dependencies.PSObject.Properties.Name -contains $packageName) {
      $doc.dependencies.PSObject.Properties.Remove($packageName)
    }
    if ($doc.dsh -and $doc.dsh.profile -and $doc.dsh.profile.bundles) {
      $doc.dsh.profile.bundles = @($doc.dsh.profile.bundles | Where-Object { $_ -ne $packageName })
    }
    Write-Profile $doc
    if (Test-Path -LiteralPath $linkPath) {
      $target = Get-LinkTarget $linkPath
      if ($target -ne '[real-directory]') {
        if ($DryRun) { Write-Host ('[DryRun] would remove link: ' + $target) }
        else { cmd.exe /c rmdir "$linkPath" | Out-Null }
      }
    }
    Write-Host 'Uninstalled from profile. Restart DSH.' -ForegroundColor Green
    exit 0
  }

  $doc = Read-Profile
  if (-not ($doc.PSObject.Properties.Name -contains 'dependencies')) { $doc | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{}) }
  if (-not ($doc.PSObject.Properties.Name -contains 'dsh')) { $doc | Add-Member -NotePropertyName dsh -NotePropertyValue ([pscustomobject]@{}) }
  if (-not ($doc.dsh.PSObject.Properties.Name -contains 'profile')) { $doc.dsh | Add-Member -NotePropertyName profile -NotePropertyValue ([pscustomobject]@{}) }
  if (-not ($doc.dsh.profile.PSObject.Properties.Name -contains 'bundles')) { $doc.dsh.profile | Add-Member -NotePropertyName bundles -NotePropertyValue @() }

  $linkSpec = 'link:' + ($packageDir -replace '\\', '/')
  $doc.dependencies | Add-Member -NotePropertyName $packageName -NotePropertyValue $linkSpec -Force
  $bundles = @($doc.dsh.profile.bundles)
  if ($bundles -notcontains $packageName) { $bundles += $packageName }
  $doc.dsh.profile.bundles = $bundles

  New-PackageLink
  Write-Profile $doc
  $pkg = Get-Content -LiteralPath $packageJson -Raw -Encoding UTF8 | ConvertFrom-Json
  Write-Host ('Installed ' + $packageName + ' ' + $pkg.version + ' into ' + $ProfileDir) -ForegroundColor Green
  Write-Host 'Fully quit and reopen DSH to load the plugin.' -ForegroundColor Green
} finally {
  Release-ProfileLock $lockHandle
}
