param([int]$OwnerPid, [string]$HostDirectory, [long]$DeadlineMs, [string]$PreviousGeneration)
$ErrorActionPreference = 'Stop'
$owner = Get-Process -Id $OwnerPid -ErrorAction Stop
$ownerFile = Join-Path $HostDirectory 'owner'
$errorFile = Join-Path $HostDirectory 'last-error.txt'
$stage = 'GUI has not claimed a new generation'
$ready = $null
$failed = $null
try {
    while ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -lt $DeadlineMs) {
        if ($owner.HasExited) { throw "WIRE GUI exited $($owner.ExitCode) before readiness ($stage)." }
        if (!$ready -and [IO.File]::Exists($ownerFile)) {
            $stream = [IO.FileStream]::new($ownerFile, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
            $reader = [IO.StreamReader]::new($stream)
            try { $id = $reader.ReadToEnd() } finally { $reader.Dispose() }
            if ($id -ne $PreviousGeneration -and $id -cmatch '^[0-9a-f]{32}$') {
                $ready = [Threading.EventWaitHandle]::OpenExisting("Local\WIRE-$id-ready", [Security.AccessControl.EventWaitHandleRights]::Synchronize)
                $failed = [Threading.EventWaitHandle]::OpenExisting("Local\WIRE-$id-failed", [Security.AccessControl.EventWaitHandleRights]::Synchronize)
                $stage = 'GUI claimed this generation; managed launcher has not confirmed readiness'
            }
        }
        if ($ready) {
            $signal = [Threading.WaitHandle]::WaitAny(@($ready, $failed), 100)
            if ($signal -eq 0) { return }
            if ($signal -eq 1) { throw "WIRE refused startup: $([IO.File]::ReadAllText($errorFile))" }
            continue
        }
        Start-Sleep -Milliseconds 50
    }
    throw "WIRE startup timed out: $stage."
} finally {
    if ($ready) { $ready.Dispose() }
    if ($failed) { $failed.Dispose() }
    $owner.Dispose()
}
