[CmdletBinding()]
param(
    [switch]$Deploy,
    [string]$RenderServiceId = ''
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
$toolRoot = Join-Path $projectRoot '.local/deploy-tools'
$binDirectory = Join-Path $toolRoot 'bin'
New-Item -ItemType Directory -Path $binDirectory -Force | Out-Null
$env:UV_CACHE_DIR = Join-Path $projectRoot '.local/uv-cache'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $projectRoot '.local/python'
$env:npm_config_cache = Join-Path $projectRoot '.local/npm-cache'
$env:SUPABASE_TELEMETRY_DISABLED = '1'
$env:VERCEL_TELEMETRY_DISABLED = '1'
$env:PATH = $binDirectory + [IO.Path]::PathSeparator + $env:PATH
$failures = [Collections.Generic.List[string]]::new()
$pythonExe = Join-Path $projectRoot '.local/deploy-venv/Scripts/python.exe'
$vercelEntry = Join-Path $projectRoot '.local/vercel-cli/node_modules/vercel/dist/vc.js'
$supabaseEntry = Join-Path $projectRoot 'node_modules/supabase/dist/supabase.js'
$renderExe = Join-Path $toolRoot 'render/render.exe'

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE" }
}

function Invoke-SetupStep {
    param([string]$Name, [scriptblock]$Action)
    Write-Output "Preparing $Name"
    try { & $Action } catch {
        $failures.Add("${Name}: $($_.Exception.Message)")
        Write-Warning "${Name}: $($_.Exception.Message)"
    }
}

# Install a separate environment; preserve the original .venv and local database.
Invoke-SetupStep 'Python and backend dependencies' {
    $uv = Get-Command uv -ErrorAction SilentlyContinue
    if (-not $uv) {
        throw 'Install uv from its official documentation (https://docs.astral.sh/uv/getting-started/installation/) and rerun.'
    }
    Invoke-Checked $uv.Source @('python', 'install', '3.13', '--no-registry')
    Invoke-Checked $uv.Source @('venv', '--seed', '--allow-existing', '--python', '3.13', '.local/deploy-venv')
    Invoke-Checked $uv.Source @('pip', 'install', '--python', $pythonExe, '-r', 'backend/requirements.txt')
    Invoke-Checked $pythonExe @('-m', 'pip', 'check')
    Invoke-Checked $pythonExe @('-c', "import sys; sys.path.insert(0, 'backend'); import hosted, monitoring")
    Invoke-Checked $pythonExe @('-m', 'unittest', 'discover', '-s', 'backend/tests')
}

Invoke-SetupStep 'Vercel CLI' {
    if (-not (Test-Path -LiteralPath $vercelEntry)) {
        Invoke-Checked 'npm.cmd' @('install', '--prefix', '.local/vercel-cli', '--save-exact',
            'vercel@69.10.0', '--no-fund', '--no-audit', '--fetch-retries=0', '--fetch-timeout=15000')
    }
    $vercelShim = '@echo off' + "`r`n" + 'node "' + $vercelEntry + '" %*' + "`r`n"
    Set-Content -LiteralPath (Join-Path $binDirectory 'vercel.cmd') -Value $vercelShim -Encoding ASCII
    Invoke-Checked 'node' @($vercelEntry, '--version')
}

Invoke-SetupStep 'Supabase CLI' {
    if (-not (Test-Path -LiteralPath $supabaseEntry)) {
        Invoke-Checked 'npm.cmd' @('ci', '--no-fund', '--no-audit', '--fetch-retries=0', '--fetch-timeout=15000')
    }
    $supabaseShim = '@echo off' + "`r`n" + 'node "' + $supabaseEntry + '" %*' + "`r`n"
    Set-Content -LiteralPath (Join-Path $binDirectory 'supabase.cmd') -Value $supabaseShim -Encoding ASCII
    Invoke-Checked 'node' @($supabaseEntry, '--version')
}

Invoke-SetupStep 'Render CLI' {
    if (-not (Test-Path -LiteralPath $renderExe)) {
        # Use only the official release and verify its published SHA256 checksum.
        $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/render-oss/cli/releases/latest' -TimeoutSec 20
        $assets = @($release.assets | Where-Object {
            $_.name -match '(?i)windows.*(amd64|x86_64)\.(zip|tar\.gz)$'
        })
        $checksums = @($release.assets | Where-Object { $_.name -match '(?i)checksums.*\.txt$' })
        if ($assets.Count -ne 1 -or $checksums.Count -ne 1) {
            throw 'The official release must contain one Windows amd64 archive and one checksum file. Inspect https://github.com/render-oss/cli/releases.'
        }
        $downloadDirectory = Join-Path $toolRoot ('render-download-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $downloadDirectory | Out-Null
        $archivePath = Join-Path $downloadDirectory $assets[0].name
        $checksumPath = Join-Path $downloadDirectory 'checksums.txt'
        Invoke-WebRequest -UseBasicParsing -Uri $assets[0].browser_download_url -OutFile $archivePath -TimeoutSec 60
        Invoke-WebRequest -UseBasicParsing -Uri $checksums[0].browser_download_url -OutFile $checksumPath -TimeoutSec 30
        $pattern = '^([a-fA-F0-9]{64})\s+\*?' + [regex]::Escape($assets[0].name) + '$'
        $hashLines = @(Get-Content -LiteralPath $checksumPath | Where-Object { $_ -match $pattern })
        if ($hashLines.Count -ne 1 -or $hashLines[0] -notmatch $pattern) { throw 'The release checksum entry is missing or ambiguous.' }
        $expectedHash = $matches[1]
        if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -ne $expectedHash) {
            throw 'Render archive checksum verification failed; the downloaded file will not be executed.'
        }
        $extractPath = Join-Path $downloadDirectory 'extracted'
        New-Item -ItemType Directory -Path $extractPath | Out-Null
        if ($archivePath.EndsWith('.zip')) {
            Expand-Archive -LiteralPath $archivePath -DestinationPath $extractPath
        } else {
            Invoke-Checked 'tar.exe' @('-xzf', $archivePath, '-C', $extractPath)
        }
        $executables = @(Get-ChildItem -LiteralPath $extractPath -Recurse -File -Filter 'render.exe')
        if ($executables.Count -ne 1) { throw 'Expected one render.exe in the official archive.' }
        New-Item -ItemType Directory -Path (Split-Path -Parent $renderExe) -Force | Out-Null
        Copy-Item -LiteralPath $executables[0].FullName -Destination $renderExe
    }
    $renderShim = '@echo off' + "`r`n" + '"' + $renderExe + '" %*' + "`r`n"
    Set-Content -LiteralPath (Join-Path $binDirectory 'render.cmd') -Value $renderShim -Encoding ASCII
    Invoke-Checked $renderExe @('--version')
}

if ($failures.Count) {
    throw "Setup is incomplete; deployment has not started.`n$($failures -join "`n")"
}

Write-Output "Deployment commands are available in this PowerShell session via $binDirectory"
Write-Output 'Authenticate if needed: render login; vercel login; supabase login'
if ($Deploy) {
    if (-not $RenderServiceId) { throw 'Pass -RenderServiceId with the existing marketmitra-api service ID from render services.' }
    & (Join-Path $PSScriptRoot 'deploy.ps1') -RenderServiceId $RenderServiceId -Python $pythonExe `
        -RenderCli $renderExe -VercelCli (Join-Path $binDirectory 'vercel.cmd') -SkipDatabase
} else {
    Write-Output 'After authentication, rerun with -Deploy -RenderServiceId <existing-api-service-id> to test and deploy.'
}
