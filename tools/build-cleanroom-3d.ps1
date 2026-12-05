$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
Push-Location $project
try {
  node (Join-Path $PSScriptRoot 'build-cleanroom-3d.mjs')
  if ($LASTEXITCODE -ne 0) { throw "cleanroom bundle failed with exit code $LASTEXITCODE" }
} finally {
  Pop-Location
}
