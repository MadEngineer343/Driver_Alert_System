# Starts the database and the server. Both listen only on this laptop unless backend\.env says otherwise.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
. "$root\tools\env.ps1"
function Test-Database { $c = New-Object Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', 27017); $true } catch { $false } finally { $c.Close() } }

$mongo = $null
if (-not (Test-Database)) {
  New-Item -ItemType Directory -Force "$root\data\db" | Out-Null
  $mongo = Start-Process "$root\tools\mongodb\bin\mongod.exe" -PassThru -WindowStyle Hidden -ArgumentList "--dbpath `"$root\data\db`" --bind_ip 127.0.0.1 --port 27017 --logpath `"$root\data\mongod.log`""
  Write-Host 'Starting the database'
  $end = (Get-Date).AddSeconds(60)
  while (-not (Test-Database)) {
    if ($mongo.HasExited -or (Get-Date) -gt $end) { throw "The database did not start. See $root\data\mongod.log" }
    Start-Sleep -Milliseconds 300
  }
}
try { Set-Location "$root\backend"; & node --env-file-if-exists=.env src/server.js }
finally { if ($mongo -and -not $mongo.HasExited) { Stop-Process -Id $mongo.Id; Write-Host 'Database stopped.' } }