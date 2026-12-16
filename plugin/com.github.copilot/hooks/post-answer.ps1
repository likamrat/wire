# The WIRE plugin's stop hook on Windows: in the Copilot app, a turn WIRE answered (a WIRE tool ran, or the question went to the WIRE
# agent) that ends with no message the user can see (WIRE's answer only in task_complete's summary, or nowhere) is continued once to
# post it (agentStop). Any other turn is left alone, and so is a terminal's CLI, which prints the summary, a turn that changed files or
# ran a shell command, and a second stop. Same rules as post-answer.mjs, from routes.json.
# Run as a script block with the hook's input, so no script policy applies.
param([string]$Raw, [string]$Folder = $PSScriptRoot)
$output = '{}'
try {
    $file = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $Folder 'routes.json') | ConvertFrom-Json
    $given = $Raw | ConvertFrom-Json
    $path = [string]$given.transcriptPath
    # Only where the summary isn't shown as the answer: the Copilot app, which names itself in AI_AGENT for the CLI it runs. A
    # terminal's Copilot CLI prints task_complete's summary, so asking there would show the answer twice.
    $inApp = [string]$env:AI_AGENT -match 'copilot_app'
    if ($inApp -and -not ($given.stopHookActive -or $given.stop_hook_active) -and $path -and (Test-Path -LiteralPath $path)) {
        # The transcript's last 4 MB, read while Copilot keeps writing it.
        $stream = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite, Delete')
        try {
            $start = [Math]::Max(0, $stream.Length - 4MB)
            $null = $stream.Seek($start, 'Begin')
            $text = [IO.StreamReader]::new($stream, [Text.UTF8Encoding]::new($false)).ReadToEnd()
        } finally { $stream.Dispose() }
        $lines = $text -split "`n"
        if ($start -gt 0) { $lines = $lines | Select-Object -Skip 1 }
        $visible = $false; $wire = $false; $changed = $false; $selected = $null
        # A turn in a chat whose selected agent is WIRE is WIRE's turn too, even with no WIRE tool: the latest selection decides.
        for ($i = $lines.Count - 1; $i -ge 0 -and $null -eq $selected; $i--) {
            if ($lines[$i] -notmatch '"type":"subagent\.(selected|deselected)"') { continue }
            try { $event = $lines[$i] | ConvertFrom-Json } catch { continue }
            if ($event.agentId) { continue }
            $selected = $event.type -eq 'subagent.selected' -and [string]$event.data.agentName -match '(^|:)wire$'
        }
        # The current turn's events, newest first, back to the question the user typed.
        for ($i = $lines.Count - 1; $i -ge 0; $i--) {
            $line = $lines[$i]
            if ($line -notmatch '"type":"(user\.message|assistant\.message|tool\.execution_start)"') { continue }
            try { $event = $line | ConvertFrom-Json } catch { continue }
            if ($event.agentId) { continue }
            $data = $event.data
            if ($event.type -eq 'user.message') {
                $content = ([string]$data.content).Trim()
                if ($content -and -not $data.isAutopilotContinuation -and $content -ne $file.unposted -and -not [regex]::IsMatch($content, $file.notTyped)) { break }
            } elseif ($event.type -eq 'assistant.message') {
                if (([string]$data.content).Trim()) { $visible = $true }
            } elseif ($event.type -eq 'tool.execution_start') {
                $name = [string]$data.toolName
                # A WIRE tool, or a question handed to the WIRE agent ("wire", "wire:wire").
                if ($name -match '^wire_' -or ($name -eq 'task' -and [string]$data.arguments.agent_type -match '(^|:)wire$')) { $wire = $true }
                if ($name -match '^(edit|create|write|apply_patch|str_replace\w*|powershell|bash|shell|write_\w+)$') { $changed = $true }
            }
        }
        if (($wire -or $selected -eq $true) -and -not $visible -and -not $changed) {
            $output = @{ decision = 'block'; reason = $file.unposted } | ConvertTo-Json -Compress
        }
    }
} catch { $output = '{}' }
# UTF-8 bytes straight to stdout: the console's code page (437 on a fresh machine) would garble anything outside ASCII.
$bytes = [Text.UTF8Encoding]::new($false).GetBytes($output)
$stdout = [Console]::OpenStandardOutput()
$stdout.Write($bytes, 0, $bytes.Length)
$stdout.Flush()
