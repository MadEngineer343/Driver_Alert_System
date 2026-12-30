# Puts the app on the phone connected by USB, and lets it reach the server through the cable.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
. "$root\tools\env.ps1"
$phones = @(adb devices | Select-Object -Skip 1 | Where-Object { $_ -match '\S' })
if (-not $phones) { throw 'No phone found. Connect it by USB and switch on USB debugging.' }
if ($phones -match 'unauthorized') { throw 'Unlock the phone, tap Allow on its "Allow USB debugging" message, then run this again.' }
if ($phones.Count -gt 1) { throw 'More than one phone is connected. Leave only one.' }
adb install -r "$root\driver-alert-app.apk"
if ($LASTEXITCODE) { throw 'The phone refused the app. The reason is in the line above.' }
adb reverse tcp:4000 tcp:4000
Write-Host 'Done. Open Driver Alert on the phone.'