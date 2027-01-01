# Builds nx2upload for Windows. Double-click scripts\build-windows.cmd, or run this file in PowerShell.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host "Install Node.js 22 or newer first: https://nodejs.org"; exit 1 }
if ([int](node -p "process.versions.node.split('.')[0]") -lt 22) { Write-Host "Node.js 22 or newer is needed. This is $(node -v)."; exit 1 }
npm.cmd ci
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# Build and sign the optional WinUSB driver catalog so Setup can offer a driver-free USB option.
# Best-effort: any failure leaves build/driver with just the INF, and Setup then skips the driver
# step (USB still works via Zadig, Wi-Fi is unaffected). Never fails the build.
try {
  $drv = Join-Path (Get-Location) "build\driver"
  if (Test-Path (Join-Path $drv "nx2usb.inf")) {
    Remove-Item (Join-Path $drv "nx2usb.cat"), (Join-Path $drv "nx2usb.cer") -ErrorAction SilentlyContinue
    Import-Module PKI -ErrorAction SilentlyContinue
    if (-not (Get-PSDrive Cert -ErrorAction SilentlyContinue)) {
      New-PSDrive -Name Cert -PSProvider Certificate -Root "\" -Scope Global -ErrorAction SilentlyContinue | Out-Null
    }
    $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=nx2upload" `
      -CertStoreLocation "Cert:\CurrentUser\My" -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(10)
    Export-Certificate -Cert $cert -FilePath (Join-Path $drv "nx2usb.cer") -Type CERT | Out-Null
    $pfx = Join-Path $env:TEMP "nx2usb.pfx"
    $pw = ConvertTo-SecureString -String "nx2usb" -Force -AsPlainText
    Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $pw | Out-Null
    $inf2cat = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\*\x86\Inf2Cat.exe" -ErrorAction SilentlyContinue | Select-Object -Last 1
    $signtool = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue | Select-Object -Last 1
    if ($inf2cat -and $signtool) {
      & $inf2cat.FullName "/driver:$drv" "/os:10_X64,Server10_X64"
      & $signtool.FullName sign /fd SHA256 /f $pfx /p "nx2usb" (Join-Path $drv "nx2usb.cat")
      if (Test-Path (Join-Path $drv "nx2usb.cat")) { Write-Host "WinUSB driver: catalog built and signed" }
      else { Write-Host "WinUSB driver: Inf2Cat produced no catalog; Setup will skip the USB step" }
    } else {
      Write-Host "WinUSB driver: Inf2Cat/signtool not found; Setup will skip the USB step"
    }
  }
} catch { Write-Host "WinUSB driver: skipped ($($_.Exception.Message))" }

node scripts/app.mjs win
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Get-ChildItem release -Filter "nx2upload-*" | Select-Object Name, Length
