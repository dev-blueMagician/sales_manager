<#
  Removes what setup-main-pc.ps1 set up: the service and the firewall rule. The uninstaller runs it.
  The data folder, %ProgramData%\SalesManager, with the database, the photos and the backups, is kept.
  The power and Windows Update settings are left as they are.
#>
param([Parameter(Mandatory = $true)][string]$AppDir)

$service = Join-Path $AppDir 'SalesManagerService.exe'
if ((Get-Service -Name 'SalesManager' -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $service)) {
  & $service stop | Out-Null
  & $service uninstall | Out-Null
}
Get-NetFirewallRule -Name 'SalesManager-In' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
exit 0
