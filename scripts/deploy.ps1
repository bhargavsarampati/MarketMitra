[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$RenderServiceId,
    [string[]]$MonitoringServiceIds = @(),
    [string]$Python = '.venv/Scripts/python.exe',
    [string]$RenderCli = 'render',
    [string]$VercelCli = '',
    [switch]$SkipDatabase,
    [string]$CommitMessage = 'Fix Groq quota handling and add monitoring',
    [string]$ProjectRef = 'algwvfyrqehbvfbkpzlo',
    [string]$SourceCheckout = '.local/render-source'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
if ($Python -eq '.venv/Scripts/python.exe' -and (Test-Path -LiteralPath '.local/deploy-venv/Scripts/python.exe')) {
    $Python = '.local/deploy-venv/Scripts/python.exe'
}
if ($RenderCli -eq 'render' -and -not (Get-Command render -ErrorAction SilentlyContinue) `
        -and (Test-Path -LiteralPath '.local/deploy-tools/render/render.exe')) {
    $RenderCli = Join-Path $projectRoot '.local/deploy-tools/render/render.exe'
}

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE" }
}

if (-not $VercelCli) {
    if (Get-Command vercel.cmd -ErrorAction SilentlyContinue) {
        $VercelCli = 'vercel.cmd'
    } else {
        $VercelCli = Join-Path $projectRoot '.local/vercel-cli/node_modules/.bin/vercel.cmd'
    }
}
$supabaseCli = Join-Path $projectRoot 'node_modules/.bin/supabase.cmd'
$programs = @($Python, $RenderCli, $VercelCli, 'git', 'npm.cmd', 'node')
if (-not $SkipDatabase) { $programs += $supabaseCli }
foreach ($program in $programs) {
    if (-not (Get-Command $program -ErrorAction SilentlyContinue)) { throw "Required command unavailable: $program" }
}
if (-not $SkipDatabase) {
    $linkedRef = (Get-Content -LiteralPath 'supabase/.temp/project-ref' -Raw).Trim()
    if ($linkedRef -ne $ProjectRef) { throw 'The linked Supabase project differs from the deployment target.' }
}
$checkoutPath = (Resolve-Path -LiteralPath $SourceCheckout).Path
$safeCheckout = $checkoutPath.Replace('\', '/')
$gitArgs = @('-c', "safe.directory=$safeCheckout", '-C', $checkoutPath)
$remote = & git @gitArgs remote get-url origin
if ($LASTEXITCODE -ne 0 -or $remote.Trim() -ne 'https://github.com/bhargavsarampati/MarketMitra.git') {
    throw 'The source checkout must point to the existing MarketMitra repository.'
}
$branch = & git @gitArgs branch --show-current
if ($LASTEXITCODE -ne 0 -or $branch.Trim() -ne 'deploy/render-vercel') { throw 'Expected deployment branch deploy/render-vercel.' }
$dirty = & git @gitArgs status --porcelain
if ($LASTEXITCODE -ne 0 -or $dirty) { throw 'The deployment checkout must be clean. Preserve its changes before deploying.' }
if (-not (Test-Path -LiteralPath 'monitoring/secrets/metrics_token') -and -not $env:METRICS_TOKEN) {
    throw 'Run npm.cmd run monitoring:setup and set the matching METRICS_TOKEN on Render first.'
}

# Complete authentication and validation before changing any hosted service.
Invoke-Checked $Python @('--version')
Invoke-Checked $VercelCli @('whoami')
Invoke-Checked $RenderCli @('services', '--output', 'json')
if (-not $SkipDatabase) { Invoke-Checked $supabaseCli @('projects', 'list') }
Invoke-Checked $Python @('-m', 'pip', 'check')
Invoke-Checked $Python @('-c', "import sys; sys.path.insert(0, 'backend'); import hosted, monitoring")
Invoke-Checked $Python @('-m', 'unittest', 'discover', '-s', 'backend/tests')
Invoke-Checked 'npm.cmd' @('test', '-w', 'frontend')
Invoke-Checked 'npm.cmd' @('run', 'build')
Invoke-Checked 'npm.cmd' @('run', 'test:rate-limit-ui')
if (-not $SkipDatabase) {
    Invoke-Checked $supabaseCli @('db', 'push', "--remote=$ProjectRef", '--skip-vault', '--dry-run')
}

# Copy application sources, never local credentials, databases, CLI state, or build caches.
$folders = @('backend', 'frontend/src', 'frontend/public', 'frontend/tests', 'supabase/migrations', 'monitoring', 'scripts')
$files = @('package.json', 'package-lock.json', '.gitignore', '.dockerignore', '.env.example', 'README.md',
    'DEPLOYMENT.md', 'dev.mjs', 'render.yaml', 'frontend/package.json', 'frontend/index.html',
    'frontend/tsconfig.json', 'frontend/vercel.json', 'supabase/README.md', 'supabase/config.jsonc')
foreach ($folder in $folders) {
    $files += Get-ChildItem -LiteralPath $folder -File -Recurse | ForEach-Object {
        $relative = $_.FullName.Substring($projectRoot.Length + 1).Replace('\', '/')
        if ($relative -notmatch '(^|/)(__pycache__|secrets|node_modules)(/|$)' -and $_.Extension -ne '.pyc') { $relative }
    }
}
foreach ($file in $files) {
    $destination = Join-Path $checkoutPath $file
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $projectRoot $file) -Destination $destination -Force
}
Invoke-Checked 'git' ($gitArgs + @('add', '--', 'backend', 'frontend', 'supabase', 'monitoring', 'scripts',
    'package.json', 'package-lock.json', '.gitignore', '.dockerignore', '.env.example', 'README.md', 'DEPLOYMENT.md', 'dev.mjs', 'render.yaml'))
Invoke-Checked 'git' ($gitArgs + @('diff', '--cached', '--check'))
Invoke-Checked 'git' ($gitArgs + @('diff', '--cached', '--stat'))
& git @gitArgs diff --cached --quiet
if ($LASTEXITCODE -eq 1) {
    Invoke-Checked 'git' ($gitArgs + @('commit', '-m', $CommitMessage))
} elseif ($LASTEXITCODE -ne 0) {
    throw 'Could not inspect the staged deployment changes.'
}

# Existing data is retained; this integration introduces no database migrations.
if (-not $SkipDatabase) {
    Invoke-Checked $supabaseCli @('db', 'push', "--remote=$ProjectRef", '--skip-vault')
}
Invoke-Checked 'git' ($gitArgs + @('push', 'origin', 'deploy/render-vercel'))
Invoke-Checked $RenderCli @('deploys', 'create', $RenderServiceId, '--wait', '--confirm')
foreach ($serviceId in $MonitoringServiceIds) {
    Invoke-Checked $RenderCli @('deploys', 'create', $serviceId, '--wait', '--confirm')
}
Copy-Item -LiteralPath 'frontend/vercel.json' -Destination 'frontend/dist/vercel.json' -Force
Invoke-Checked $VercelCli @('deploy', '--cwd', 'frontend/dist', '--project', 'marketmitra', '--prod', '--scope', 'saiteja6', '--yes')
Invoke-Checked 'node' @('scripts/verify-deployment.mjs')
