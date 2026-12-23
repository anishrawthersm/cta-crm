# Opens the CTA CRM on this Windows laptop (docs/cta/guides/open-and-verify.md). Safe to run every time.
# Works in Windows PowerShell 5.1 and PowerShell 7. Nothing is sent anywhere: email, AI and messaging stay off.
param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
trap { Write-Host ""; Write-Host "The CRM did not open: $_" -ForegroundColor Red; exit 1 }

$CtaDir = Split-Path -Parent $PSScriptRoot
$AppDir = Resolve-Path (Join-Path $CtaDir '..\twenty-apps\internal\cta-crm')
$RepoDir = Resolve-Path (Join-Path $CtaDir '..\..')
$EnvFile = Join-Path $CtaDir 'deploy\.env.demo'
$ComposeFile = Join-Path $CtaDir 'deploy\docker-compose.demo.yml'
# Docker Desktop installs per user by default, or for all users.
$DockerDir = if ($env:LOCALAPPDATA) {
  "$env:LOCALAPPDATA\Programs\DockerDesktop", "$env:ProgramFiles\Docker\Docker" | Where-Object { Test-Path $_ } | Select-Object -First 1
}
$CrmUrl = 'http://localhost:2021'
# Kept in a data volume, so deleting the data also makes the next start set everything up again.
$MarkerFile = '/app/packages/twenty-server/.local-storage/.cta-installed-commit'
# Seeded dev-admin token of the public twenty-app-dev image (not a secret; also in the app's vitest config).
$DevToken = ([regex]::Match((Get-Content (Join-Path $AppDir 'vitest.config.ts') -Raw), "'(eyJ[^']*)'")).Groups[1].Value

# Windows PowerShell 5.1 turns redirected native stderr into a terminating error under 'Stop'.
function Test-Native([scriptblock]$Command) {
  $ErrorActionPreference = 'Continue'
  & $Command *> $null
  return $LASTEXITCODE -eq 0
}

function New-RandomBytes([int]$Count) {
  $bytes = New-Object byte[] $Count
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $generator.GetBytes($bytes); $generator.Dispose()
  return $bytes
}

function Install-Docker {
  Write-Host 'The CRM needs Docker Desktop, a free program for companies under 250 people and USD 10 million revenue.'
  Write-Host 'This downloads it from Docker (several hundred MB) and also turns on the Windows feature it uses (WSL).'
  Write-Host 'Windows may ask for administrator approval, and you will need to restart afterwards.'
  if ((Read-Host 'Install it now? Type Y for yes') -notmatch '^\s*y') { throw 'Docker Desktop is needed to open the CRM. Nothing was installed.' }
  if (-not (Test-Native { wsl.exe --status })) {
    $wsl = Start-Process wsl.exe -ArgumentList '--install', '--no-distribution' -Verb RunAs -Wait -PassThru
    if ($wsl.ExitCode -ne 0) { throw "Turning on WSL failed (code $($wsl.ExitCode))." }
  }
  winget install --exact --id Docker.DockerDesktop --source winget
  if ($LASTEXITCODE -ne 0) { throw 'Docker Desktop was not installed; see the message above.' }
  Write-Host ''
  Write-Host 'Docker Desktop is installed. Restart Windows, then open the CRM again the same way.' -ForegroundColor Green
}

function Start-Docker {
  if (Test-Native { docker info }) { return }
  if (-not $DockerDir) { throw 'Docker is installed but not running. Start it, then run this again.' }
  Write-Host 'Starting Docker Desktop (if it shows its terms, read and accept them to continue)...'
  Start-Process (Join-Path $DockerDir 'Docker Desktop.exe')
  for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Seconds 5; if (Test-Native { docker info }) { return } }
  throw 'Docker Desktop did not finish starting in 5 minutes. Check its window, then run this again.'
}

function Wait-ForUrl([string]$Name, [string]$Url) {
  for ($i = 0; $i -lt 120; $i++) {
    try { Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 5 | Out-Null; Write-Host "    ok: $Name"; return } catch { Start-Sleep -Seconds 5 }
  }
  throw "$Name did not start ($Url). See: docker compose -f $ComposeFile logs"
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  if (-not $DockerDir) { Install-Docker; return }
  $env:PATH = "$DockerDir\resources\bin;$env:PATH"
}
Start-Docker

$newSecrets = -not (Test-Path $EnvFile)
if ($newSecrets) {
  "CTA_INTERNAL_API_TOKEN=$(-join (New-RandomBytes 24 | ForEach-Object { $_.ToString('x2') }))" | Set-Content -Encoding ascii $EnvFile
}
if (-not (Select-String -Path $EnvFile -Pattern '^TWENTY_DEV_TOKEN=' -Quiet)) { "TWENTY_DEV_TOKEN=$DevToken" | Add-Content -Encoding ascii $EnvFile }
# Local key for encrypting stored payloads; the engine image refuses to start without one.
if (-not (Select-String -Path $EnvFile -Pattern '^CTA_PAYLOAD_ENCRYPTION_KEYS=' -Quiet)) {
  "CTA_PAYLOAD_ENCRYPTION_KEYS=demo1:$([Convert]::ToBase64String((New-RandomBytes 32)))" | Add-Content -Encoding ascii $EnvFile
}
$InternalToken = ((Get-Content $EnvFile | Where-Object { $_ -like 'CTA_INTERNAL_API_TOKEN=*' }) -split '=', 2)[1]

Write-Host '1/5 Starting the CRM (the first run downloads it, about 5-10 minutes)...'
docker compose --env-file $EnvFile -f $ComposeFile up -d --build
if ($LASTEXITCODE -ne 0) { throw 'docker compose failed; see the output above.' }

Write-Host '2/5 Waiting for services...'
Wait-ForUrl 'Twenty' "$CrmUrl/healthz"
Wait-ForUrl 'CTA engine' 'http://localhost:3010/readyz'

$commit = git -C $RepoDir rev-parse HEAD
$installed = docker compose --env-file $EnvFile -f $ComposeFile exec -T twenty sh -c "if [ -f $MarkerFile ]; then cat $MarkerFile; fi"
if ($LASTEXITCODE -ne 0) { throw 'Could not read the CRM data volume; see the output above.' }
$firstRun = $newSecrets -or -not $installed

if ($firstRun -or $installed -ne $commit) {
  Write-Host '3/5 and 4/5 Installing the CTA screens and fields...'
  # In a Linux container: on Windows the Twenty CLI sends backslash paths, which the server rejects.
  $setup = 'mkdir /tmp/app && cd /src && tar --exclude=./node_modules --exclude=./.twenty -cf - . | tar -xf - -C /tmp/app' +
    ' && cd /tmp/app && yarn install --immutable && npx --yes twenty@2.68.0 app apply --create'
  # Only once: running it again would bring back demo records the user has deleted.
  if ($firstRun) { $setup += ' && yarn seed:demo' }
  $env:TWENTY_API_URL = $CrmUrl; $env:TWENTY_API_KEY = $DevToken; $env:CTA_INTERNAL_API_TOKEN = $InternalToken
  # Shares the CRM container's network, so the address is localhost there too.
  $twentyContainer = docker compose --env-file $EnvFile -f $ComposeFile ps --quiet twenty
  docker run --rm --network "container:$twentyContainer" --env TWENTY_API_URL --env TWENTY_API_KEY --env CTA_INTERNAL_API_TOKEN --volume "${AppDir}:/src:ro" cta-crm-cta:demo sh -c $setup
  if ($LASTEXITCODE -ne 0) { throw 'Installing the CTA app failed; see the output above.' }
  docker compose --env-file $EnvFile -f $ComposeFile exec -T twenty sh -c "echo $commit > $MarkerFile"
  if ($LASTEXITCODE -ne 0) { throw 'Could not record the finished setup.' }
} else {
  Write-Host '3/5 and 4/5 Already set up.'
}

Write-Host "5/5 The CRM is ready at $CrmUrl - click Continue, then Sign in; the demo login is already filled in." -ForegroundColor Green
if (-not $NoBrowser) { Start-Process $CrmUrl }
Write-Host "Press Ctrl+K inside it for 'Talk to CRM' or 'CRM health and demo'. To stop it, quit Docker Desktop; your data is kept."
