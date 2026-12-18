# The WIRE plugin's prompt hook on Windows: a chat's first question, typed by the user, that WIRE answers gets a short routing note
# added to the model's copy of it (userPromptTransformed); the prompt the user sees is unchanged and any other question passes through
# untouched. Never a sub-agent's prompt, another session's or a system message, or a later question in the chat.
# Same rules as route-to-wire.mjs, from routes.json. Run as a script block with the hook's input, so no script policy applies.
param([string]$Raw, [string]$Folder = $PSScriptRoot)
$output = '{}'
try {
    $file = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $Folder 'routes.json') | ConvertFrom-Json
    $given = $Raw | ConvertFrom-Json
    $prompt = [string]$given.prompt
    $content = [string]$given.transformedPrompt
    $typed = -not $given.agentId -and -not $given.agentType -and -not [regex]::IsMatch("$prompt`n$content", $file.notTyped)
    if ($typed -and $content) {
        # A chat's first typed question only: each chat leaves a small marker, and markers older than a week are cleared.
        $marks = Join-Path $(if ($env:COPILOT_PLUGIN_DATA) { $env:COPILOT_PLUGIN_DATA } else { [IO.Path]::GetTempPath() }) 'wire-prompt-hook'
        $id = ([string]$given.sessionId) -replace '[^A-Za-z0-9-]', ''
        $mark = if ($id) { Join-Path $marks $id } else { $null }
        $first = -not $mark -or -not (Test-Path -LiteralPath $mark)
        if ($mark) {
            New-Item -ItemType Directory -Force -Path $marks | Out-Null
            New-Item -ItemType File -Force -Path $mark | Out-Null
            Get-ChildItem -LiteralPath $marks -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-7) } | Remove-Item -Force -ErrorAction SilentlyContinue
        }
        if ($first) {
            # Only the user's words: what the app appends after them (a system notification) never decides a route.
            $asked = [regex]::Replace($prompt, $file.appended, '')
            $ignore = [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
            $task = [regex]::Replace($asked, $file.navigation.quoted, '"text"')
            $compound = [regex]::IsMatch($task, $file.navigation.compound, $ignore)
            $directions = -not $compound -and [regex]::IsMatch($task, $file.navigation.intent, $ignore) -and
                [regex]::IsMatch($task, $file.navigation.target, $ignore) -and -not [regex]::IsMatch($task, $file.navigation.records, $ignore)
            foreach ($route in $file.routes) {
                if ($directions) { break }
                if ($route.offWire -and $compound) { continue }
                if ([regex]::IsMatch($task, $route.pattern, $ignore) -and -not ($route.unless -and [regex]::IsMatch($task, $route.unless, $ignore))) {
                    $output = @{ modifiedTransformedPrompt = "$content`n`n$($route.note)" } | ConvertTo-Json -Compress
                    break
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
