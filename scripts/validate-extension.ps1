param(
  [string]$RootDir = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = "Stop"

$root = (Resolve-Path -LiteralPath $RootDir).Path
$manifestPath = Join-Path $root "manifest.json"

if (-not (Test-Path -LiteralPath $manifestPath)) {
  throw "manifest.json was not found at $manifestPath"
}

$manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $manifestPath | ConvertFrom-Json

if ($manifest.manifest_version -ne 3) {
  throw "Expected manifest_version 3."
}

if (-not ($manifest.version -match "^\d+(\.\d+){0,3}$")) {
  throw "Chrome extension version must use 1-4 dot-separated integers: $($manifest.version)"
}

$requiredFiles = [System.Collections.Generic.List[string]]::new()
$requiredFiles.Add("manifest.json")

if ($manifest.background.service_worker) {
  $requiredFiles.Add([string]$manifest.background.service_worker)
}

if ($manifest.action.default_popup) {
  $requiredFiles.Add([string]$manifest.action.default_popup)
}

foreach ($icon in $manifest.icons.PSObject.Properties) {
  $requiredFiles.Add([string]$icon.Value)
}

foreach ($icon in $manifest.action.default_icon.PSObject.Properties) {
  $requiredFiles.Add([string]$icon.Value)
}

foreach ($scriptGroup in @($manifest.content_scripts)) {
  foreach ($script in @($scriptGroup.js)) {
    $requiredFiles.Add([string]$script)
  }
}

$missing = @()
foreach ($relativePath in ($requiredFiles | Select-Object -Unique)) {
  $fullPath = Join-Path $root $relativePath
  if (-not (Test-Path -LiteralPath $fullPath)) {
    $missing += $relativePath
  }
}

if ($missing.Count -gt 0) {
  throw "Manifest references missing files: $($missing -join ', ')"
}

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  Get-ChildItem -LiteralPath (Join-Path $root "src") -Recurse -Filter *.js | ForEach-Object {
    & $node.Source --check $_.FullName
    if ($LASTEXITCODE -ne 0) {
      throw "JavaScript syntax check failed: $($_.FullName)"
    }
  }
} else {
  Write-Warning "Node.js was not found; skipped JavaScript syntax checks."
}

Write-Host "Extension validation passed for version $($manifest.version)."
