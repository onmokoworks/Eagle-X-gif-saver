param(
  [string]$RootDir = (Split-Path -Parent $PSScriptRoot),
  [string]$DistDir = "dist",
  [switch]$VerifyTag
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path -LiteralPath $RootDir).Path
$dist = if ([System.IO.Path]::IsPathRooted($DistDir)) {
  $DistDir
} else {
  Join-Path $root $DistDir
}

& (Join-Path $root "scripts/validate-extension.ps1") -RootDir $root

$manifestPath = Join-Path $root "manifest.json"
$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $manifestPath | ConvertFrom-Json
$version = [string]$manifest.version
$expectedTag = "v$version"

if ($VerifyTag) {
  $tag = [string]$env:GITHUB_REF_NAME
  if (-not $tag) {
    $useNativeErrors = Get-Variable -Name PSNativeCommandUseErrorActionPreference -Scope Local -ErrorAction SilentlyContinue
    if ($useNativeErrors) {
      $oldNativeErrorPreference = $PSNativeCommandUseErrorActionPreference
      $PSNativeCommandUseErrorActionPreference = $false
    }

    try {
      $tag = (& git -C $root describe --tags --exact-match 2>$null)
      if ($LASTEXITCODE -ne 0) {
        $tag = ""
      }
    } finally {
      if ($useNativeErrors) {
        $PSNativeCommandUseErrorActionPreference = $oldNativeErrorPreference
      }
    }
  }
  if ($tag -ne $expectedTag) {
    throw "Release tag must match manifest.json version. Expected $expectedTag, got '$tag'."
  }
}

$packageName = "eagle-gif-saver-for-x-v$version"
$stage = Join-Path $dist "_stage_$packageName"
$zipPath = Join-Path $dist "$packageName.zip"
$notesPath = Join-Path $dist "release-notes.md"

if (Test-Path -LiteralPath $stage) {
  Remove-Item -LiteralPath $stage -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $stage, $dist | Out-Null

$topLevelFiles = @(
  "manifest.json",
  "LICENSE",
  "README.md",
  "README.ja.md"
)

foreach ($file in $topLevelFiles) {
  $source = Join-Path $root $file
  if (Test-Path -LiteralPath $source) {
    Copy-Item -LiteralPath $source -Destination (Join-Path $stage $file) -Force
  }
}

Copy-Item -LiteralPath (Join-Path $root "src") -Destination (Join-Path $stage "src") -Recurse -Force

if (Test-Path -LiteralPath $zipPath) {
  Remove-Item -LiteralPath $zipPath -Force
}

$stageItems = Get-ChildItem -LiteralPath $stage -Force
Compress-Archive -LiteralPath $stageItems.FullName -DestinationPath $zipPath -Force

@"
## Eagle GIF Saver for X $expectedTag

Download ``$packageName.zip`` and load the unzipped folder as an unpacked Chrome/Edge extension.

### Install

1. Download the ZIP attached to this release.
2. Unzip it.
3. Open ``chrome://extensions`` or ``edge://extensions``.
4. Enable Developer mode.
5. Click Load unpacked and select the unzipped folder that contains ``manifest.json``.

Eagle must be running before saving GIFs.
"@ | Set-Content -Encoding UTF8 -LiteralPath $notesPath

Remove-Item -LiteralPath $stage -Recurse -Force

Write-Host "Created $zipPath"
Write-Host "Created $notesPath"
