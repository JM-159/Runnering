<#
.SYNOPSIS
  Creates, changes or removes the Windows scheduled task that syncs Garmin into Runnering every day.

.EXAMPLE
  .\scripts\schedule-garmin-sync.ps1                  # daily at 9:00 AM and 9:00 PM
.EXAMPLE
  .\scripts\schedule-garmin-sync.ps1 -At 06:30,20:00  # change the times (24-hour, one or more)
.EXAMPLE
  .\scripts\schedule-garmin-sync.ps1 -Remove      # stop the daily sync

.NOTES
  The task runs as you, only while you're signed in to Windows, so it needs no
  password. If the PC is off or asleep at that time, it runs as soon as it can.
  Each run's result is written to data\last-sync.json, and Runnering shows it if it failed.
#>
param(
  [string[]]$At = @('09:00', '21:00'),
  [switch]$Remove,
  [string]$Python = 'D:\garmin_mcp\.venv\Scripts\pythonw.exe'
)

$ErrorActionPreference = 'Stop'
$name = 'Runnering Garmin sync'
$root = Split-Path -Parent $PSScriptRoot

if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Output "Removed the '$name' task. Garmin will only sync when you press Sync."
  return
}

if (-not (Test-Path $Python)) { throw "Can't find $Python. Pass -Python with the pythonw.exe that has garminconnect installed." }

$script = Join-Path $root 'scripts\garmin_sync.py'
$out = Join-Path $root 'data\garmin.json'
# pythonw runs without opening a console window.
$action = New-ScheduledTaskAction -Execute $Python -Argument "-I `"$script`" --out `"$out`" --source scheduled" -WorkingDirectory $root
# "-File script.ps1 -At 09:00,21:00" arrives as one string, so split on commas too.
$At = @($At | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$trigger = @($At | ForEach-Object { New-ScheduledTaskTrigger -Daily -At ([datetime]::ParseExact($_, 'HH:mm', $null)) })
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $name -Description "Syncs runs, races and profile from Garmin Connect into Runnering ($root\data). Created by scripts\schedule-garmin-sync.ps1." `
  -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null

$next = (Get-ScheduledTaskInfo -TaskName $name).NextRunTime
Write-Output "Garmin will sync into Runnering every day at $($At -join ' and '). Next run: $next"
