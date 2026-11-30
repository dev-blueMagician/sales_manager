<#
  Sets up the main PC (FR-D1, FR-D4, FR-D7). The installer runs it as an administrator after copying the files.

  - The Windows service: installed (or reinstalled, on an update) and started.
  - The firewall: the port is opened to SalesManager.exe on private networks only. With -AllowPublic (two PCs joined
    without a router, which Windows can't identify, so it keeps the network public), on any network, but only to PCs
    on the same local network.
  - Power: the PC never sleeps or hibernates while plugged in.
  - Windows Update: its active hours are the store's opening hours, so it doesn't restart the PC while the store
    is open.
  - Optionally, the network it is on now is made private, so the clerk's PC can reach it.

  Everything it does is written to %ProgramData%\SalesManager\logs\setup.log.
#>
param(
  [Parameter(Mandatory = $true)][string]$AppDir,
  [int]$Port = 5180,
  [int]$OpenFrom = 8,
  [int]$OpenTo = 21,
  [switch]$MakeNetworkPrivate,
  [switch]$AllowPublic
)

$ErrorActionPreference = 'Stop'
$logs = Join-Path $env:ProgramData 'SalesManager\logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
Start-Transcript -Path (Join-Path $logs 'setup.log') -Append | Out-Null
try {
  Write-Output "Setting up Sales Manager in $AppDir (port $Port, store open ${OpenFrom}:00 to ${OpenTo}:00)."
  $exe = Join-Path $AppDir 'SalesManager.exe'
  $service = Join-Path $AppDir 'SalesManagerService.exe'
  $config = Join-Path $AppDir 'SalesManagerService.xml'

  # The port the server listens on.
  if ($Port -lt 1024 -or $Port -gt 65535) { throw "The port must be between 1024 and 65535, not $Port." }
  $xml = Get-Content -LiteralPath $config -Raw
  $xml = $xml -replace '<env name="SALES_PORT" value="\d+"/>', "<env name=`"SALES_PORT`" value=`"$Port`"/>"
  Set-Content -LiteralPath $config -Value $xml -Encoding UTF8

  # The service: an update reinstalls it, so it picks up the new settings.
  if (Get-Service -Name 'SalesManager' -ErrorAction SilentlyContinue) {
    Write-Output 'Reinstalling the service.'
    & $service stop | Out-Null
    & $service uninstall | Out-Null
    Start-Sleep -Seconds 2
  }
  & $service install
  if ($LASTEXITCODE -ne 0) { throw "The service could not be installed (WinSW exit code $LASTEXITCODE)." }

  # The firewall rule: this port, this program, private networks only; or, without a router, any network but only
  # from the local one.
  Get-NetFirewallRule -Name 'SalesManager-In' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  $rule = @{
    Name        = 'SalesManager-In'
    DisplayName = 'Sales Manager (store network)'
    Description = 'Lets the clerk''s PC reach Sales Manager on the store network.'
    Direction   = 'Inbound'
    Action      = 'Allow'
    Protocol    = 'TCP'
    LocalPort   = @($Port, ($Port + 1))
    Program     = $exe
  }
  if ($AllowPublic) {
    New-NetFirewallRule @rule -Profile Any -RemoteAddress LocalSubnet | Out-Null
    Write-Output "Firewall: ports $Port and $($Port + 1) (the training copy) open on any network, to PCs on the local network only."
  }
  else {
    New-NetFirewallRule @rule -Profile Private | Out-Null
    Write-Output "Firewall: ports $Port and $($Port + 1) (the training copy) open on private networks."
  }

  if ($MakeNetworkPrivate) {
    Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' } | ForEach-Object {
      Set-NetConnectionProfile -InterfaceIndex $_.InterfaceIndex -NetworkCategory Private
      Write-Output "The network ""$($_.Name)"" is now private."
    }
  }
  $public = @(Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' })
  if ($public.Count -gt 0 -and -not $AllowPublic) {
    Write-Output "Note: the network ""$($public[0].Name)"" is public, so the clerk's PC can't reach this PC until it is made private."
  }

  # Power: never sleep or hibernate while plugged in (FR-D4).
  powercfg /change standby-timeout-ac 0
  powercfg /change hibernate-timeout-ac 0
  Write-Output 'Power: never sleeps while plugged in.'

  # Windows Update: no restarts during the store's opening hours (at most 18 hours).
  if ($OpenFrom -lt 0 -or $OpenFrom -gt 23 -or $OpenTo -lt 0 -or $OpenTo -gt 23 -or $OpenFrom -eq $OpenTo) {
    throw 'The opening hours must be two different hours from 0 to 23.'
  }
  $span = ($OpenTo - $OpenFrom + 24) % 24
  if ($span -gt 18) { $OpenTo = ($OpenFrom + 18) % 24; Write-Output "Windows allows at most 18 active hours; they end at ${OpenTo}:00." }
  $key = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'
  if (-not (Test-Path $key)) { New-Item -Path $key | Out-Null }
  Set-ItemProperty -Path $key -Name 'ActiveHoursStart' -Value $OpenFrom -Type DWord
  Set-ItemProperty -Path $key -Name 'ActiveHoursEnd' -Value $OpenTo -Type DWord
  Set-ItemProperty -Path $key -Name 'SmartActiveHoursState' -Value 0 -Type DWord
  Write-Output "Windows Update: active hours ${OpenFrom}:00 to ${OpenTo}:00."

  & $service start
  if ($LASTEXITCODE -ne 0) { throw "The service could not be started (WinSW exit code $LASTEXITCODE)." }
  # Wait until it answers, so the first window that opens doesn't show an error.
  $answered = $false
  for ($i = 0; $i -lt 30 -and -not $answered; $i++) {
    try {
      Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri "http://localhost:$Port/api/status" | Out-Null
      $answered = $true
    }
    catch { Start-Sleep -Seconds 1 }
  }
  if (-not $answered) { throw "The service started but doesn't answer on port $Port. See the logs in $logs." }
  Write-Output 'The Sales Manager service is running.'
}
catch {
  Write-Output "FAILED: $($_.Exception.Message)"
  Stop-Transcript | Out-Null
  exit 1
}
Stop-Transcript | Out-Null
exit 0
