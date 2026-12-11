# The WIRE plugin's closing-summary hook on Windows: before task_complete in a turn WIRE didn't answer and that changed no files, the
# summary keeps only the reply's own finding (preToolUse, modifiedArgs). A sentence that points back at the reply ("I explained it
# above"), narrates the work, or says something the reply never said is dropped; with nothing left, the reply's first sentences stand
# in. WIRE's answers are checked by the WIRE extension (wire-completion.mjs). Same rules as closing-summary.mjs, from routes.json.
# Run as a script block with the hook's input, so no script policy applies.
param([string]$Raw, [string]$Folder = $PSScriptRoot)
$output = '{}'
try {
    $file = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $Folder 'routes.json') | ConvertFrom-Json
    $given = $Raw | ConvertFrom-Json
    $summary = $given.toolArgs.summary
    if ($given.toolName -eq 'task_complete' -and -not $given.agentId -and $summary -is [string]) {
        $path = [string]$given.transcriptPath
        if (-not $path) {
            $id = ([string]$given.sessionId) -replace '[^A-Za-z0-9-]', ''
            $home_ = if ($env:COPILOT_HOME) { $env:COPILOT_HOME } else { Join-Path ([Environment]::GetFolderPath('UserProfile')) '.copilot' }
            if ($id) { $path = Join-Path (Join-Path (Join-Path $home_ 'session-state') $id) 'events.jsonl' }
        }
        if ($path -and (Test-Path -LiteralPath $path)) {
            # The transcript's last 4 MB, read while Copilot keeps writing it.
            $stream = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite, Delete')
            try {
                $start = [Math]::Max(0, $stream.Length - 4MB)
                $null = $stream.Seek($start, 'Begin')
                $text = [IO.StreamReader]::new($stream, [Text.UTF8Encoding]::new($false)).ReadToEnd()
            } finally { $stream.Dispose() }
            $lines = $text -split "`n"
            if ($start -gt 0) { $lines = $lines | Select-Object -Skip 1 }
            $replies = [Collections.Generic.List[string]]::new(); $wire = $false; $changed = $false
            # The current turn's events, newest first, back to the question the user typed.
            for ($i = $lines.Count - 1; $i -ge 0; $i--) {
                $line = $lines[$i]
                if ($line -notmatch '^\{"type":"(user\.message|assistant\.message|tool\.execution_start)"') { continue }
                try { $event = $line | ConvertFrom-Json } catch { continue }
                $main = -not $event.agentId
                $data = $event.data
                if ($event.type -eq 'user.message' -and $main) {
                    $content = ([string]$data.content).Trim()
                    if ($content -and -not $data.isAutopilotContinuation -and $content -ne $file.unposted -and -not [regex]::IsMatch($content, $file.notTyped)) { break }
                } elseif ($event.type -eq 'assistant.message') {
                    if (([string]$data.content).Trim()) { $replies.Insert(0, [string]$data.content) }
                } else {
                    $name = [string]$data.toolName
                    if ($name -match '^wire_') { $wire = $true }
                    if ($main -and $name -match '^(edit|create|write|apply_patch|str_replace\w*|powershell|bash|shell|write_\w+)$') { $changed = $true }
                }
            }
            $reply = $replies -join "`n`n"
            if (-not $wire -and -not $changed -and $reply.Trim()) {
                $ignore = [Text.RegularExpressions.RegexOptions]::IgnoreCase
                $common = 'the and for with that this from you your are was were its into can not but has have will then than when which what also one any all each only more most other there their they them how use using just about' -split ' '
                $words = { param($t) @([regex]::Matches(([string]$t).ToLowerInvariant(), "[\p{L}\p{N}][\p{L}\p{N}+#.'’-]*[\p{L}\p{N}]|[\p{L}\p{N}]") | ForEach-Object Value | Where-Object { $_.Length -ge 3 -and $common -notcontains $_ }) }
                $split = { param($t) @(([string]$t) -split '(?<=[.!?])\s+' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
                $known = [Collections.Generic.HashSet[string]]::new([string[]](& $words $reply))
                $all = @(& $split $summary)
                $kept = @($all | Where-Object {
                    $sentence = $_
                    if ([regex]::IsMatch($sentence, $file.pointer, $ignore) -or [regex]::IsMatch($sentence, $file.process, $ignore)) { return $false }
                    $said = @(& $words $sentence)
                    $said.Count -gt 0 -and (@($said | Where-Object { $known.Contains($_) }).Count / $said.Count) -ge 0.8
                })
                if ($kept.Count -ne $all.Count) {
                    $new = $kept -join ' '
                    if (-not $new) {
                        # The reply's finding: its first sentence with a share, else its first lines of prose, one sentence or two when the first is short.
                        $prose = @(([regex]::Replace($reply, '```[\s\S]*?(```|$)', "`n")) -split "`n" | ForEach-Object { ($_.Trim() -replace '^([-*]|\d+\.)\s+', '') -replace '\*\*', '' } | Where-Object { $_ -and $_ -notmatch '^(#|\||>)' })
                        $figure = @($prose | ForEach-Object { & $split $_ } | Where-Object { $_ -match '\d+(\.\d+)?% \(' }) | Select-Object -First 1
                        if ($figure) { $new = $figure } elseif ($prose.Count) {
                            $first = @(& $split $prose[0])
                            $new = $(if ($first.Count -gt 1 -and $first[0].Length -lt 80) { "$($first[0]) $($first[1])" } else { $first[0] }) -replace '[:;,]$', '.'
                        }
                    }
                    if ($new) {
                        $args_ = @{}
                        foreach ($property in $given.toolArgs.PSObject.Properties) { $args_[$property.Name] = $property.Value }
                        $args_['summary'] = $new
                        $output = @{ modifiedArgs = $args_ } | ConvertTo-Json -Compress -Depth 20
                    }
                }
            }
        }
    }
} catch { $output = '{}' }
# UTF-8 bytes straight to stdout: the console's code page (437 on a fresh machine) would garble anything outside ASCII.
$bytes = [Text.UTF8Encoding]::new($false).GetBytes($output)
$stdout = [Console]::OpenStandardOutput()
$stdout.Write($bytes, 0, $bytes.Length)
$stdout.Flush()
