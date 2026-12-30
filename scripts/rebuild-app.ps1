# Builds the phone app into driver-alert-app.apk. Needed only after the code in mobile\ changes.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
. "$root\tools\env.ps1"
Set-Location "$root\mobile\android"
& .\gradlew.bat assembleRelease --console=plain
if ($LASTEXITCODE) { throw 'The build failed. The reason is in the lines above.' }
Copy-Item app\build\outputs\apk\release\app-release.apk "$root\driver-alert-app.apk"
Write-Host "Ready: $root\driver-alert-app.apk"