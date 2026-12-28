# Builds nx2upload for Windows. Double-click scripts\build-windows.cmd, or run this file in PowerShell.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host "Install Node.js 22 or newer first: https://nodejs.org"; exit 1 }
if ([int](node -p "process.versions.node.split('.')[0]") -lt 22) { Write-Host "Node.js 22 or newer is needed. This is $(node -v)."; exit 1 }
npm.cmd ci
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node scripts/app.mjs win
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Get-ChildItem release -Filter "nx2upload-*" | Select-Object Name, Length
