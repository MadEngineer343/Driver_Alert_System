# Sends the saved versions of this project to GitHub. The first time, GitHub opens a sign-in window.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
. "$root\tools\env.ps1"
Set-Location $root
Write-Host 'Uploading. If a GitHub window opens, choose "Sign in with your browser".'
$ErrorActionPreference = 'Continue' # Git writes its progress as if it were an error
git push -u origin main
if ($LASTEXITCODE) { Write-Host 'The upload did not finish. The reason is in the lines above.' }
else { Write-Host 'Done. The project is on GitHub.' }