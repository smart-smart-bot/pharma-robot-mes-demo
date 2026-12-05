$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$vendor = Join-Path $project 'site\vendor'
$esbuild = Join-Path $project 'vendor-src\tools\node_modules\.bin\esbuild.cmd'
$entry = Join-Path $PSScriptRoot 'cleanroom-3d.mjs'
$bundle = Join-Path $vendor 'cleanroom-3d.js'

New-Item -ItemType Directory -Path $vendor -Force | Out-Null
& $esbuild $entry --bundle --minify --format=esm --platform=browser --legal-comments=eof "--outfile=$bundle"
if ($LASTEXITCODE -ne 0) { throw "esbuild failed with exit code $LASTEXITCODE" }
Copy-Item -LiteralPath (Join-Path $project 'vendor-src\three\LICENSE') -Destination (Join-Path $vendor 'LICENSE')
