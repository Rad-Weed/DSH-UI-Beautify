# build-dist.ps1 - packaging recipe for dsh-ui-beautify
#   Checks the 3 version spots match and builds <workspace>/dist/dsh-ui-beautify-<version>.zip
# NOTE 1: keep this file pure ASCII - Windows PowerShell 5.1 reads BOM-less files as ANSI.
# NOTE 2: every path here is built ABSOLUTE.
# Usage: powershell -ExecutionPolicy Bypass -File <plugin>\tools\build-dist.ps1
$ErrorActionPreference = 'Stop'
$scriptDir = (Resolve-Path $PSScriptRoot).Path
$pluginDir = Split-Path -Parent $scriptDir          # <workspace>\dsh-ui-beautify
$workspace = Split-Path -Parent $pluginDir          # <workspace>
$plugin = Split-Path -Leaf $pluginDir
Set-Location $workspace
[Environment]::CurrentDirectory = $workspace

$pkgRaw = [System.IO.File]::ReadAllText((Join-Path $pluginDir 'package.json'))
$version = [regex]::Match($pkgRaw, '"version"\s*:\s*"([^"]+)"').Groups[1].Value
$vClient = (Select-String -Path (Join-Path $pluginDir 'lib\client.js') -Pattern "VERSION = '([^']+)'").Matches[0].Groups[1].Value
$vHost = (Select-String -Path (Join-Path $pluginDir 'lib\index.js') -Pattern "PLUGIN_VERSION = '([^']+)'").Matches[0].Groups[1].Value
if ($vClient -ne $version -or $vHost -ne $version) {
  throw "version mismatch: pkg=$version / client=$vClient / host=$vHost"
}
"pluginDir : $pluginDir"
"workspace : $workspace"
"versions consistent: $version"

$distDir = Join-Path $workspace 'dist'
New-Item -ItemType Directory -Force $distDir | Out-Null
$out = Join-Path $distDir "$plugin-$version.zip"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$entries = @(
  'package.json', 'cordis.patch.yml', 'README.md', 'CHANGELOG.md', 'CODE-REVIEW-2026-12-25.md', 'CODE-REVIEW-2026-12-30.md', 'LICENSE',
  'install-dsh-ui-beautify.ps1', 'install-dsh-ui-beautify.cmd',
  'lib/client.js', 'lib/index.js',
  'assets/deepseek-4k.webp', 'assets/deepseek-4k-1080.webp', 'assets/deepseek-4k-1440.webp',
  'assets/deepseek-bw-nowater.webp', 'assets/deepseek-bw-nowater-1080.webp', 'assets/deepseek-bw-nowater-1440.webp',
  'assets/deepseek-dark.webp', 'assets/deepseek-dark-1080.webp', 'assets/deepseek-dark-1440.webp',
  'assets/splash.html', 'assets/plugin-icon.png',
  'scripts/uninstall-cleanup.ps1',
  'test/host.test.mjs', 'test/client.test.mjs', 'test/fake-dom.js'
)
if (Test-Path $out) { Remove-Item $out -Force }
$zip = [System.IO.Compression.ZipFile]::Open($out, 'Create')
try {
  foreach ($rel in $entries) {
    $src = Join-Path $pluginDir ($rel -replace '/', '\')
    if (-not (Test-Path $src)) { throw "missing file: $rel" }
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Resolve-Path $src), "$plugin-$version/$rel", 'Optimal')
  }
} finally { $zip.Dispose() }

$z = [System.IO.Compression.ZipFile]::OpenRead($out)
try {
  $z.Entries | ForEach-Object { '{0,9}  {1}' -f $_.Length, $_.FullName }
  "entries: $($z.Entries.Count)"
} finally { $z.Dispose() }
Get-Item $out | ForEach-Object { "zip: $($_.FullName)"; "zip bytes: $($_.Length)" }
Get-FileHash $out -Algorithm SHA256 | ForEach-Object { "SHA256: $($_.Hash)" }
