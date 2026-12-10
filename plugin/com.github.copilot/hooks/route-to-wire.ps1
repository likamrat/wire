# The WIRE plugin's prompt hook on Windows: a question WIRE answers gets a short routing note added to the model's copy of it
# (userPromptTransformed); the prompt the user sees is unchanged and any other question passes through untouched.
# Same rules as route-to-wire.mjs, from routes.json. Run as a script block with the hook's input, so no script policy applies.
param([string]$Raw, [string]$Folder = $PSScriptRoot)
$output = '{}'
try {
    $routes = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $Folder 'routes.json') | ConvertFrom-Json).routes
    $given = $Raw | ConvertFrom-Json
    $prompt = [string]$given.prompt
    $content = [string]$given.transformedPrompt
    foreach ($route in $routes) {
        if ($content -and [regex]::IsMatch($prompt, $route.pattern, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)) {
            $output = @{ modifiedTransformedPrompt = "$content`n`n$($route.note)" } | ConvertTo-Json -Compress
            break
        }
    }
} catch { $output = '{}' }
# UTF-8 bytes straight to stdout: the console's code page (437 on a fresh machine) would garble anything outside ASCII.
$bytes = [Text.UTF8Encoding]::new($false).GetBytes($output)
$stdout = [Console]::OpenStandardOutput()
$stdout.Write($bytes, 0, $bytes.Length)
$stdout.Flush()
