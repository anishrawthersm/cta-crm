# One command to open the CTA CRM on this Windows laptop with demo data (docs/cta/guides/open-and-verify.md).
# Needs Docker Desktop and Node 26. Nothing is sent anywhere: email, AI and messaging stay off.
$ErrorActionPreference = 'Stop'

$CtaDir = Split-Path -Parent $PSScriptRoot
$AppDir = Resolve-Path (Join-Path $CtaDir '..\twenty-apps\internal\cta-crm')
$RepoDir = Resolve-Path (Join-Path $CtaDir '..\..')
$EnvFile = Join-Path $CtaDir 'deploy\.env.demo'
$ComposeFile = Join-Path $CtaDir 'deploy\docker-compose.demo.yml'
$Yarn = Join-Path $RepoDir '.yarn\releases\yarn-4.18.1.cjs'
# Seeded dev-admin token of the public twenty-app-dev image (not a secret; also in the app's vitest config).
$DevToken = ([regex]::Match((Get-Content (Join-Path $AppDir 'vitest.config.ts') -Raw), "'(eyJ[^']*)'")).Groups[1].Value

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker Desktop is not installed. Install it, restart Windows, then run this again.' }
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker is installed but not running. Start Docker Desktop, then run this again.' }

if (-not (Test-Path $EnvFile)) {
  $bytes = New-Object byte[] 24; [System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
  "CTA_INTERNAL_API_TOKEN=$(-join ($bytes | ForEach-Object { $_.ToString('x2') }))" | Set-Content -Encoding ascii $EnvFile
}
if (-not (Select-String -Path $EnvFile -Pattern '^TWENTY_DEV_TOKEN=' -Quiet)) { "TWENTY_DEV_TOKEN=$DevToken" | Add-Content -Encoding ascii $EnvFile }
# Local key for encrypting stored payloads; the engine image refuses to start without one.
if (-not (Select-String -Path $EnvFile -Pattern '^CTA_PAYLOAD_ENCRYPTION_KEYS=' -Quiet)) {
  $keyBytes = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Fill($keyBytes)
  "CTA_PAYLOAD_ENCRYPTION_KEYS=demo1:$([Convert]::ToBase64String($keyBytes))" | Add-Content -Encoding ascii $EnvFile
}
$InternalToken = ((Get-Content $EnvFile | Where-Object { $_ -like 'CTA_INTERNAL_API_TOKEN=*' }) -split '=', 2)[1]

Write-Host '1/5 Starting Twenty and the CTA engine (first run downloads images, ~5-10 minutes)...'
docker compose --env-file $EnvFile -f $ComposeFile up -d --build
if ($LASTEXITCODE -ne 0) { throw 'docker compose failed; see the output above.' }

function Wait-ForUrl([string]$Name, [string]$Url) {
  for ($i = 0; $i -lt 120; $i++) {
    try { Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 5 | Out-Null; Write-Host "    ok: $Name"; return } catch { Start-Sleep -Seconds 5 }
  }
  throw "$Name did not start ($Url). See: docker compose -f $ComposeFile logs"
}
Write-Host '2/5 Waiting for services...'
Wait-ForUrl 'Twenty' 'http://localhost:2021/healthz'
Wait-ForUrl 'CTA engine' 'http://localhost:3010/readyz'

Write-Host '3/5 Installing the CTA app into Twenty...'
Push-Location $AppDir
try {
  node $Yarn install | Out-Null
  $env:TWENTY_API_URL = 'http://localhost:2021'; $env:TWENTY_API_KEY = $DevToken
  npx --yes twenty@2.68.0 app apply --create
  if ($LASTEXITCODE -ne 0) { throw 'Installing the CTA app failed.' }

  Write-Host '4/5 Loading synthetic demo data...'
  $env:CTA_INTERNAL_API_TOKEN = $InternalToken
  node $Yarn seed:demo
  if ($LASTEXITCODE -ne 0) { throw 'Loading demo data failed.' }
} finally {
  Pop-Location
}

Write-Host "5/5 Opening http://localhost:2021 - choose 'Continue with Email' and use the prefilled demo login."
Start-Process 'http://localhost:2021'
Write-Host "Then press Ctrl+K and pick 'CRM health and demo' or 'Talk to CRM'. Stop everything with: docker compose -f $ComposeFile down"
