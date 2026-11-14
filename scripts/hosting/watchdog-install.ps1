<#
.SYNOPSIS
  Registers (or removes) the DayTradeTycoonWatchdog task: watchdog.ps1 every five minutes, under the same kind
  of principal as the DayTradeTycoonHost task (no stored password in either mode).

.DESCRIPTION
  Default: the task runs only while this user is logged on. Two triggers carry the five-minute repetition: one
  from now, so the task runs without a new logon, and one at each logon of this user.

  -Unattended: the task runs whether or not this user is logged on (S4U), on one five-minute clock that keeps
  its phase across restarts. Needs an elevated PowerShell. Install the host task the same way
  (host.ps1 install-task -Unattended), or the watchdog can only start a host that waits for a logon.

  Re-running this script replaces the task only when its action is this script's; a task of the same name that
  runs something else is refused, as host.ps1 -Action install-task does. A plain re-run over an unattended
  task is refused too, so it is never turned back into a logon-only task by accident.
#>
param(
  [string]$RuntimeRoot = (Join-Path $env:USERPROFILE 'YilutekServices\DayTradeTycoon'),
  [switch]$Uninstall,
  [switch]$Unattended
)

$ErrorActionPreference = 'Stop'
$taskName = 'DayTradeTycoonWatchdog'
$workspaceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$scriptPath = Join-Path $PSScriptRoot 'watchdog.ps1'
$runtimePath = [IO.Path]::GetFullPath($RuntimeRoot)
$powershellPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
. (Join-Path $PSScriptRoot 'task-schedule.ps1')

function Quote-TaskArgument([string]$Value) {
  if ($Value.Contains('"') -or $Value.EndsWith('\')) { throw 'Unsupported quote or trailing slash in task path.' }
  return '"' + $Value + '"'
}

$arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ' + (Quote-TaskArgument $scriptPath) + ' -RuntimeRoot ' + (Quote-TaskArgument $runtimePath)
$existing = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
if ($existing) {
  $actions = @($existing.Actions)
  if ($actions.Count -ne 1 -or
      -not [string]::Equals($actions[0].Execute, $powershellPath, [StringComparison]::OrdinalIgnoreCase) -or
      -not [string]::Equals($actions[0].Arguments, $arguments, [StringComparison]::Ordinal)) {
    throw "Task name $taskName already belongs to another command. Refusing to replace it."
  }
}

if ($Uninstall) {
  if ($existing) { Unregister-ScheduledTask -TaskName $taskName -TaskPath '\' -Confirm:$false; Write-Output "Removed $taskName." }
  else { Write-Output 'Task not installed.' }
  exit 0
}

if (-not (Test-Path -LiteralPath $scriptPath)) { throw "Missing $scriptPath" }
if (-not (Test-Path -LiteralPath (Join-Path $runtimePath 'hosting.json'))) { throw 'Run host.ps1 init first.' }
$blocker = Get-HostingRegistrationBlocker -Unattended:$Unattended -Elevated (Test-HostingElevated) -ExistingLogonType $(if ($existing) { [string]$existing.Principal.LogonType } else { '' })
if ($blocker) { throw $blocker }
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute $powershellPath -Argument $arguments -WorkingDirectory $workspaceRoot
$schedule = New-HostingWatchdogSchedule -Identity $identity -From (Get-Date).AddMinutes(1) -Unattended:$Unattended
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 4) -MultipleInstances IgnoreNew -Hidden
Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Description $schedule.Description `
  -Action $action -Principal $schedule.Principal -Trigger $schedule.Triggers -Settings $settings -Force | Out-Null
if ($Unattended) { Write-Output "Installed unattended task: $taskName (every 5 minutes, whether or not this user is logged on; no password is stored)." }
else { Write-Output "Installed current-user task: $taskName (every 5 minutes while this user is logged on)." }
Write-Output "Log: $(Join-Path $runtimePath 'logs\watchdog.log')"
