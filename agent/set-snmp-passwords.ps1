# Asks for the two Ruijie SNMP passwords and saves them in this folder's .env file. Nothing is shown on screen or sent anywhere.
param([string]$EnvFile = (Join-Path $PSScriptRoot '.env'))
$ErrorActionPreference = 'Stop'

function Read-Hidden([string]$Label) {
  while ($true) {
    $secure = Read-Host $Label -AsSecureString
    $text = (New-Object System.Management.Automation.PSCredential 'x', $secure).GetNetworkCredential().Password
    if ($text.Length -lt 8 -or $text.Length -gt 31) { Write-Host "  That was $($text.Length) characters. It must be 8 to 31. Try again." -ForegroundColor Yellow; continue }
    if ($text -match '[\s#?"''`]') { Write-Host '  It contains a space, quotation mark, # or ?, which will not work here. Use a different password on the Ruijie page too.' -ForegroundColor Yellow; continue }
    return $text
  }
}

if (-not (Test-Path -LiteralPath $EnvFile)) { Write-Host "Settings file not found: $EnvFile" -ForegroundColor Red; exit 1 }
Write-Host 'Type each password, then press Enter. Nothing appears while you type.'
$values = [ordered]@{
  SNMP_AUTH_KEY = Read-Hidden '1. Auth Password'
  SNMP_PRIV_KEY = Read-Hidden '2. Encrypted Password'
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
Write-Host 'Saved. Both passwords are in the settings file.' -ForegroundColor Green
