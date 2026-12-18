# The WIRE plugin's stop hook on Windows: in the Copilot app, a turn WIRE answered (a WIRE tool ran, or the question went to the WIRE
# agent) that ends with no message or only prose beside completion missing a required chart is continued once to
# post it (agentStop). So is a question another session sent to a chat WIRE answered before, when the reply went only back to that
# session. Any other turn is left alone, and so is a sub-agent's own stop, a terminal's CLI, which prints the summary, a turn that
# changed files or ran a shell command, and a second stop. Same rules as post-answer.mjs, from routes.json.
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
    # A sub-agent's own stop (the WIRE agent's, started by the chat's agent): the chat's own stop decides.
    $subAgent = $given.agentId -and $given.parentAgentId
    if ($inApp -and -not $subAgent -and -not ($given.stopHookActive -or $given.stop_hook_active) -and $path -and (Test-Path -LiteralPath $path)) {
        # The transcript's last 4 MB, read while Copilot keeps writing it.
        $stream = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite, Delete')
        try {
            $start = [Math]::Max(0, $stream.Length - 4MB)
            $null = $stream.Seek($start, 'Begin')
            $text = [IO.StreamReader]::new($stream, [Text.UTF8Encoding]::new($false)).ReadToEnd()
        } finally { $stream.Dispose() }
        $lines = $text -split "`n"
        if ($start -gt 0) { $lines = $lines | Select-Object -Skip 1 }
        $visible = $false; $wire = $false; $changed = $false; $selected = $null; $relayed = $false; $sent = $false; $earlier = $false
        $resumed = [Collections.Generic.HashSet[string]]::new()
        $beside = $false; $chartOwed = $null
        $charts = [Collections.Generic.HashSet[string]]::new()
        $wireStep = { param($data) ([string]$data.toolName -match '^wire_') -or ($data.toolName -eq 'task' -and [string]$data.arguments.agent_type -match '(^|:)wire$') }
        # A turn in a chat whose selected agent is WIRE is WIRE's turn too, even with no WIRE tool: the latest selection decides.
        for ($i = $lines.Count - 1; $i -ge 0 -and $null -eq $selected; $i--) {
            if ($lines[$i] -notmatch '"type":"subagent\.(selected|deselected)"') { continue }
            try { $event = $lines[$i] | ConvertFrom-Json } catch { continue }
            if ($event.agentId) { continue }
            $selected = $event.type -eq 'subagent.selected' -and [string]$event.data.agentName -match '(^|:)wire$'
        }
        # The current turn's events, newest first, back to the question the user typed or another session sent.
        for ($i = $lines.Count - 1; $i -ge 0; $i--) {
            $line = $lines[$i]
            if ($line -notmatch '"type":"(user\.message|assistant\.message|tool\.execution_start)"' -and -not ($beside -and $line.Contains('"type":"tool.execution_complete"'))) { continue }
            try { $event = $line | ConvertFrom-Json } catch { continue }
            if ($event.agentId) { continue }
            $data = $event.data
            if ($event.type -eq 'user.message') {
                $content = ([string]$data.content).Trim()
                if ($content -and -not $data.isAutopilotContinuation -and $content -ne $file.unposted -and -not [regex]::IsMatch($content, $file.notTyped)) {
                    $delivered = [regex]::Replace([string]$data.transformedContent, '^\s*<current_datetime>[^<]*</current_datetime>\s*', '')
                    $relayed = [regex]::IsMatch($delivered, $file.relayed)
                    break
                }
            } elseif ($event.type -eq 'assistant.message') {
                if (-not ([string]$data.content).Trim()) { continue }
                if ($data.toolRequests.name -contains 'task_complete' -and $data.content -notmatch '(?m)^```(chart|json)\b') { $beside = $true }
                else { $visible = $true }
            } elseif ($event.type -eq 'tool.execution_complete') {
                $text = [string]$data.result.content
                if ($data.toolCallId -and $text -match '(?m)^```chart\s*$' -and $text.Contains('"chartRequired":true')) { $null = $charts.Add($data.toolCallId) }
            } elseif ($event.type -eq 'tool.execution_start') {
                $name = [string]$data.toolName
                # A WIRE tool, or a question handed to the WIRE agent ("wire", "wire:wire").
                if (& $wireStep $data) { $wire = $true }
                if ($null -eq $chartOwed -and $name -match '^wire_' -and $name -ne 'wire_reference') {
                    $chartOwed = $name -match '^wire_(query|trends|compare|compare_periods)$' -and $charts.Contains($data.toolCallId)
                }
                if ($name -eq 'send_session_message') { $sent = $true }
                # A follow-up to a background agent, by the name its task gave it.
                if ($name -eq 'write_agent' -and $data.arguments.agent_id) { $null = $resumed.Add([string]$data.arguments.agent_id) }
                # write_agent only messages a background agent (a follow-up to the WIRE agent): not a change.
                if ($name -match '^(edit|create|write|apply_patch|str_replace\w*|powershell|bash|shell|write_(?!agent$)\w+)$') { $changed = $true }
            }
        }
        # A follow-up to the WIRE agent this chat started, or another session's question answered only by a message back to it
        # in a chat WIRE answered before.
        if (-not $wire -and -not $visible -and ($resumed.Count -or ($relayed -and $sent))) {
            for ($i--; $i -ge 0 -and -not $wire -and -not $earlier; $i--) {
                if ($lines[$i] -notmatch '"type":"tool\.execution_start"') { continue }
                try { $event = $lines[$i] | ConvertFrom-Json } catch { continue }
                if ($event.agentId -or -not (& $wireStep $event.data)) { continue }
                if ($resumed.Contains([string]$event.data.arguments.name)) { $wire = $true }
                if ($relayed -and $sent) { $earlier = $true }
            }
        }
        if (($wire -or $selected -eq $true -or $earlier) -and -not $visible -and (-not $beside -or $chartOwed) -and -not $changed) {
            $output = @{ decision = 'block'; reason = $file.unposted } | ConvertTo-Json -Compress
        }
    }
} catch { $output = '{}' }
# UTF-8 bytes straight to stdout: the console's code page (437 on a fresh machine) would garble anything outside ASCII.
$bytes = [Text.UTF8Encoding]::new($false).GetBytes($output)
$stdout = [Console]::OpenStandardOutput()
$stdout.Write($bytes, 0, $bytes.Length)
$stdout.Flush()
