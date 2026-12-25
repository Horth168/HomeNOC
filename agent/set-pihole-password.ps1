# Asks for the Pi-hole's app password and saves it in this folder's .env file. Nothing is shown on screen or sent anywhere.
param([string]$EnvFile = (Join-Path $PSScriptRoot '.env'), [string]$PiholeHost = '')
$ErrorActionPreference = 'Stop'

function Read-Hidden([string]$Label) {
  while ($true) {
    $secure = Read-Host $Label -AsSecureString
    $text = (New-Object System.Management.Automation.PSCredential 'x', $secure).GetNetworkCredential().Password
    if ($text.Length -lt 8 -or $text.Length -gt 200) { Write-Host "  That was $($text.Length) characters, which is too short or too long. Copy the app password again." -ForegroundColor Yellow; continue }
    if ($text -match '[\s#?"''`]') { Write-Host '  It contains a space, quotation mark, # or ?, which an app password never has. Copy it again.' -ForegroundColor Yellow; continue }
    return $text
  }
}

if (-not (Test-Path -LiteralPath $EnvFile)) { Write-Host "Settings file not found: $EnvFile" -ForegroundColor Red; exit 1 }
if (-not $PiholeHost) { $PiholeHost = [string]([regex]::Matches([IO.File]::ReadAllText($EnvFile), '(?m)^\s*PIHOLE_HOST\s*=[ \t]*([^\s#]+)') | Select-Object -Last 1 | ForEach-Object { $_.Groups[1].Value }) }
if (-not $PiholeHost) { $PiholeHost = (Read-Host 'Address of the Pi-hole').Trim() }
if ($PiholeHost -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]*$') { Write-Host 'That address is not valid.' -ForegroundColor Red; exit 1 }
Write-Host 'Paste the Pi-hole app password with a right-click, then press Enter. Nothing appears on screen.'
$values = [ordered]@{
  PIHOLE_HOST = $PiholeHost
  PIHOLE_PASSWORD = Read-Hidden 'App password'
}

$text = [IO.File]::ReadAllText($EnvFile)
$newline = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
$lines = [Collections.Generic.List[string]]($text -split "`r?`n")
foreach ($name in $values.Keys) {
  # Replace every matching line: the agent uses the last one, so an old duplicate would win.
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match "^\s*$name\s*=") { $lines[$i] = "$name=$($values[$name])"; $found = $true } }
  if (-not $found) { $lines.Add("$name=$($values[$name])") }
}
# Write a complete new file first, so an interruption cannot leave the settings half written.
$temp = "$EnvFile.tmp"
[IO.File]::WriteAllText($temp, ($lines -join $newline), (New-Object Text.UTF8Encoding $false))
[IO.File]::Replace($temp, $EnvFile, [NullString]::Value)
Write-Host 'Saved. The Pi-hole app password is in the settings file.' -ForegroundColor Green
