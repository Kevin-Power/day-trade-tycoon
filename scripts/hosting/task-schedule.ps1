# Who runs the DayTradeTycoon host and watchdog tasks, and when. Shared by host.ps1 and watchdog-install.ps1.
#
# Two modes:
#   default     the user's interactive session: nothing runs until that user logs on.
#   -Unattended S4U ("run whether the user is logged on or not" with "do not store password"): the task runs in
#               session 0 as the same user after a restart nobody attends (2026-11-12: Windows Update restarted
#               the PC at 00:30 and the site stayed down until the 09:33 logon). No password is stored; the task
#               gets no network credentials and no DPAPI secrets, which the site does not use. Registering an S4U
#               task needs an elevated PowerShell.
#
# These functions only build definitions in memory; registering is the caller's step.

function Test-HostingElevated {
  $principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  return [bool]$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# A sentence saying why this registration must not go ahead, or $null when it may.
function Get-HostingRegistrationBlocker {
  param(
    [switch]$Unattended,
    [Parameter(Mandatory)][bool]$Elevated,
    # LogonType of the task already installed under this name; '' when there is none.
    [string]$ExistingLogonType = ''
  )
  if ($Unattended -and -not $Elevated) {
    return 'Unattended (S4U) registration needs an elevated PowerShell: open PowerShell with "Run as administrator" and repeat this command. Nothing was changed.'
  }
  if (-not $Unattended -and $ExistingLogonType -eq 'S4U') {
    return 'The installed task starts without a logon (S4U). A plain install would make it wait for a logon again; repeat with -Unattended from an elevated PowerShell, or remove the task first. Nothing was changed.'
  }
  return $null
}

function New-HostingHostSchedule {
  param(
    [Parameter(Mandatory)][string]$Identity,
    [switch]$Unattended
  )
  $atLogon = New-ScheduledTaskTrigger -AtLogOn -User $Identity
  if (-not $Unattended) {
    return [pscustomobject]@{
      Principal = New-ScheduledTaskPrincipal -UserId $Identity -LogonType Interactive -RunLevel Limited
      Triggers = @($atLogon)
      Description = 'DayTradeTycoon local web service and dedicated tunnel. Starts only after this user logs on.'
    }
  }
  # A minute after boot the network is up, so the tunnel does not spend its restart budget on a cold start.
  # The logon trigger stays as a second chance; IgnoreNew and the runtime lock keep it to one supervisor.
  $atBoot = New-ScheduledTaskTrigger -AtStartup
  $atBoot.Delay = 'PT1M'
  return [pscustomobject]@{
    Principal = New-ScheduledTaskPrincipal -UserId $Identity -LogonType S4U -RunLevel Limited
    Triggers = @($atBoot, $atLogon)
    Description = 'DayTradeTycoon local web service and dedicated tunnel. Starts a minute after boot without a logon (S4U, no stored password).'
  }
}

function New-HostingWatchdogSchedule {
  param(
    [Parameter(Mandatory)][string]$Identity,
    # First run of the five-minute clock.
    [Parameter(Mandatory)][datetime]$From,
    [switch]$Unattended
  )
  $every = New-TimeSpan -Minutes 5
  $clock = New-ScheduledTaskTrigger -Once -At $From -RepetitionInterval $every
  if ($Unattended) {
    # One clock only. It keeps its phase across restarts and needs no logon, so a second trigger would only add
    # checks close to these ones, and two misses must stay five minutes apart (watchdog.ps1).
    return [pscustomobject]@{
      Principal = New-ScheduledTaskPrincipal -UserId $Identity -LogonType S4U -RunLevel Limited
      Triggers = @($clock)
      Description = 'DayTradeTycoon watchdog: every five minutes, starts the host task again when its supervisor is gone on two checks in a row. Runs whether or not this user is logged on (S4U, no stored password).'
    }
  }
  $atLogon = New-ScheduledTaskTrigger -AtLogOn -User $Identity
  $atLogon.Repetition = (New-ScheduledTaskTrigger -Once -At $From -RepetitionInterval $every).Repetition
  return [pscustomobject]@{
    Principal = New-ScheduledTaskPrincipal -UserId $Identity -LogonType Interactive -RunLevel Limited
    Triggers = @($atLogon, $clock)
    Description = 'DayTradeTycoon watchdog: every five minutes, starts the host task again when its supervisor is gone on two checks in a row. Runs only while this user is logged on.'
  }
}
