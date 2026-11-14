import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const helper = fileURLToPath(new URL('./task-schedule.ps1', import.meta.url));
const hostScript = fileURLToPath(new URL('./host.ps1', import.meta.url));
const watchdogInstaller = fileURLToPath(new URL('./watchdog-install.ps1', import.meta.url));
const windowsOnly = { skip: process.platform !== 'win32', timeout: 25000 };
const quote = (value) => `'${value.replaceAll("'", "''")}'`;

// Nothing here registers, starts or reads a real task: the helpers only build definitions in memory.
async function powershell(body) {
  const script = String.raw`
$ErrorActionPreference = 'Stop'
. ${quote(helper)}
function Show-Schedule($schedule) {
  [pscustomobject]@{
    logonType = [string]$schedule.Principal.LogonType
    runLevel = [string]$schedule.Principal.RunLevel
    user = $schedule.Principal.UserId
    description = $schedule.Description
    triggers = @($schedule.Triggers | ForEach-Object {
      [pscustomobject]@{ kind = $_.CimClass.CimClassName; delay = $_.Delay; user = $_.UserId; interval = $_.Repetition.Interval }
    })
  }
}
${body}
`;
  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 20000 });
  return JSON.parse(stdout.trim());
}
const shown = (expression) => powershell(`Show-Schedule (${expression}) | ConvertTo-Json -Depth 6 -Compress`);

test('the default host schedule stays a logon task of the named user', windowsOnly, async () => {
  const actual = await shown(String.raw`New-HostingHostSchedule -Identity 'FIXTURE\operator'`);
  assert.equal(actual.logonType, 'Interactive');
  assert.equal(actual.runLevel, 'Limited');
  assert.equal(actual.user, 'FIXTURE\\operator');
  assert.deepEqual(actual.triggers.map((trigger) => trigger.kind), ['MSFT_TaskLogonTrigger']);
  assert.equal(actual.triggers[0].user, 'FIXTURE\\operator');
  assert.match(actual.description, /only after this user logs on/);
});

test('the unattended host schedule starts at boot without a logon and stores no password', windowsOnly, async () => {
  const actual = await shown(String.raw`New-HostingHostSchedule -Identity 'FIXTURE\operator' -Unattended`);
  assert.equal(actual.logonType, 'S4U');
  assert.equal(actual.runLevel, 'Limited');
  assert.equal(actual.user, 'FIXTURE\\operator');
  assert.deepEqual(actual.triggers.map((trigger) => trigger.kind), ['MSFT_TaskBootTrigger', 'MSFT_TaskLogonTrigger']);
  assert.equal(actual.triggers[0].delay, 'PT1M');
  assert.match(actual.description, /without a logon/);
});

test('the default watchdog schedule repeats every five minutes from now and from each logon', windowsOnly, async () => {
  const actual = await shown(String.raw`New-HostingWatchdogSchedule -Identity 'FIXTURE\operator' -From ([datetime]'2026-11-14T10:00:00')`);
  assert.equal(actual.logonType, 'Interactive');
  assert.equal(actual.runLevel, 'Limited');
  assert.deepEqual(actual.triggers.map((trigger) => trigger.kind), ['MSFT_TaskLogonTrigger', 'MSFT_TaskTimeTrigger']);
  assert.deepEqual(actual.triggers.map((trigger) => trigger.interval), ['PT5M', 'PT5M']);
  assert.match(actual.description, /only while this user is logged on/);
});

test('the unattended watchdog schedule keeps one five-minute clock so two checks are never close together', windowsOnly, async () => {
  const actual = await shown(String.raw`New-HostingWatchdogSchedule -Identity 'FIXTURE\operator' -From ([datetime]'2026-11-14T10:00:00') -Unattended`);
  assert.equal(actual.logonType, 'S4U');
  assert.equal(actual.runLevel, 'Limited');
  assert.deepEqual(actual.triggers.map((trigger) => trigger.kind), ['MSFT_TaskTimeTrigger']);
  assert.equal(actual.triggers[0].interval, 'PT5M');
  assert.match(actual.description, /whether or not this user is logged on/);
});

test('unattended registration is refused without elevation, before any task is touched', windowsOnly, async () => {
  const actual = await powershell(String.raw`
[pscustomobject]@{
  plain = Get-HostingRegistrationBlocker -Elevated $false
  unattendedPlainShell = Get-HostingRegistrationBlocker -Unattended -Elevated $false
  unattendedElevated = Get-HostingRegistrationBlocker -Unattended -Elevated $true
} | ConvertTo-Json -Compress`);
  assert.equal(actual.plain, null);
  assert.match(actual.unattendedPlainShell, /administrator/i);
  assert.equal(actual.unattendedElevated, null);
});

test('a plain reinstall never turns an unattended task back into a logon-only task', windowsOnly, async () => {
  const actual = await powershell(String.raw`
[pscustomobject]@{
  overUnattended = Get-HostingRegistrationBlocker -Elevated $true -ExistingLogonType 'S4U'
  overLogon = Get-HostingRegistrationBlocker -Elevated $false -ExistingLogonType 'Interactive'
  keepUnattended = Get-HostingRegistrationBlocker -Unattended -Elevated $true -ExistingLogonType 'S4U'
  upgrade = Get-HostingRegistrationBlocker -Unattended -Elevated $true -ExistingLogonType 'Interactive'
} | ConvertTo-Json -Compress`);
  assert.match(actual.overUnattended, /-Unattended/);
  assert.equal(actual.overLogon, null);
  assert.equal(actual.keepUnattended, null);
  assert.equal(actual.upgrade, null);
});

test('the elevation probe answers with a plain boolean', windowsOnly, async () => {
  const actual = await powershell(`[pscustomobject]@{ type = (Test-HostingElevated).GetType().Name } | ConvertTo-Json -Compress`);
  assert.equal(actual.type, 'Boolean');
});

test('both installers parse cleanly and build their task through the shared schedule helper', windowsOnly, async () => {
  const actual = await powershell(String.raw`
$report = foreach ($path in @(${quote(hostScript)}, ${quote(watchdogInstaller)})) {
  $tokens = $null; $errors = $null
  $ast = [Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
  $commands = @($ast.FindAll({ param($node) $node -is [Management.Automation.Language.CommandAst] }, $true) | ForEach-Object { $_.GetCommandName() } | Where-Object { $_ } | Sort-Object -Unique)
  $parameters = @($ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath })
  [pscustomobject]@{ file = (Split-Path -Leaf $path); errors = @($errors).Count; commands = $commands; parameters = $parameters }
}
ConvertTo-Json -InputObject @($report) -Depth 5 -Compress`);
  const [host, watchdog] = actual;
  assert.equal(host.file, 'host.ps1');
  assert.equal(host.errors, 0);
  assert.ok(host.parameters.includes('Unattended'));
  assert.ok(host.commands.includes('New-HostingHostSchedule'));
  assert.ok(host.commands.includes('Get-HostingRegistrationBlocker'));
  assert.ok(!host.commands.includes('New-ScheduledTaskPrincipal'), 'host.ps1 must not build its own principal beside the helper');
  assert.equal(watchdog.file, 'watchdog-install.ps1');
  assert.equal(watchdog.errors, 0);
  assert.ok(watchdog.parameters.includes('Unattended'));
  assert.ok(watchdog.commands.includes('New-HostingWatchdogSchedule'));
  assert.ok(watchdog.commands.includes('Get-HostingRegistrationBlocker'));
  assert.ok(!watchdog.commands.includes('New-ScheduledTaskPrincipal'), 'watchdog-install.ps1 must not build its own principal beside the helper');
});
