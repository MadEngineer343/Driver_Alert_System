# Builds driver-alert-app-download.apk, small enough to send to a phone. It covers 64-bit phones only.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
. "$root\tools\env.ps1"
Set-Location "$root\mobile\android"
& .\gradlew.bat assembleRelease -Psmall -PreactNativeArchitectures=arm64-v8a --console=plain
if ($LASTEXITCODE) { throw 'The build failed. The reason is in the lines above.' }
Copy-Item app\build\outputs\apk\release\app-release.apk "$root\driver-alert-app-download.apk"
Write-Host "Ready: $root\driver-alert-app-download.apk"