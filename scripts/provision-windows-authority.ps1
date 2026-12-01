<#
.SYNOPSIS
  Idempotent Administrator provisioning script for the DKF v0.13.0 Independent Verification Authority on Windows.
.DESCRIPTION
  Creates C:\ProgramData\dkf-authority\ with isolated NTFS ACLs applied BEFORE key generation:
    - Administrators & SYSTEM: Full Control
    - Implementation user (-ImplementationUser): Read-only on trust-policy.json; NO access to keys\ or ledger\
  Writes UTF-8 without BOM so Node.js JSON.parse always succeeds on Windows PowerShell 5.1.
  Sets machine-level DKF_EXECUTION_TRUST_POLICY_PATH and DKF_REQUIRE_CLEAN_GIT=1.
  Must be executed in an elevated Administrator PowerShell session by the Product Owner.
#>
[CmdletBinding()]
param(
  [string]$AuthorityRoot = "C:\ProgramData\dkf-authority",
  [string]$ImplementationUser = $env:USERNAME,
  [string]$AuthorityId = "dkf-local-authority"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Invoke-Icacls([string[]]$Arguments) {
  & icacls @Arguments | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "icacls failed (exit $LASTEXITCODE): icacls $($Arguments -join ' ')"
  }
}

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "This script must be executed in an elevated Administrator PowerShell session."
}

$keysDir     = Join-Path $AuthorityRoot "keys"
$ledgerDir   = Join-Path $AuthorityRoot "ledger"
$policyPath  = Join-Path $AuthorityRoot "trust-policy.json"
$pubKeyPath  = Join-Path $keysDir "$AuthorityId.pub.pem"
$privKeyPath = Join-Path $keysDir "$AuthorityId.priv.pem"

foreach ($dir in @($AuthorityRoot, $keysDir, $ledgerDir)) {
  if (-not (Test-Path $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
}

# Lock down NTFS ACLs BEFORE generating any private key material (reset first so no prior explicit grants survive)
foreach ($d in @($AuthorityRoot, $keysDir, $ledgerDir)) {
  Invoke-Icacls @($d, "/reset", "/T")
}
Invoke-Icacls @($AuthorityRoot, "/inheritance:r")
Invoke-Icacls @($AuthorityRoot, "/grant:r", "BUILTIN\Administrators:(OI)(CI)F", "NT AUTHORITY\SYSTEM:(OI)(CI)F")
Invoke-Icacls @($AuthorityRoot, "/grant", "$($ImplementationUser):(NP)(RX)")

Invoke-Icacls @($keysDir, "/inheritance:r")
Invoke-Icacls @($keysDir, "/grant:r", "BUILTIN\Administrators:(OI)(CI)F", "NT AUTHORITY\SYSTEM:(OI)(CI)F")

Invoke-Icacls @($ledgerDir, "/inheritance:r")
Invoke-Icacls @($ledgerDir, "/grant:r", "BUILTIN\Administrators:(OI)(CI)F", "NT AUTHORITY\SYSTEM:(OI)(CI)F")

# Generate Ed25519 key pair once (idempotent) inside already-locked keysDir
if (-not (Test-Path $privKeyPath) -or -not (Test-Path $pubKeyPath)) {
  $nodeScript = @"
const fs = require('node:fs');
const { generateKeyPairSync } = require('node:crypto');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
fs.writeFileSync(process.argv[1], privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
fs.writeFileSync(process.argv[2], publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o644 });
"@
  & node -e $nodeScript $privKeyPath $pubKeyPath
  if ($LASTEXITCODE -ne 0) {
    throw "Node.js Ed25519 key generation failed (exit $LASTEXITCODE)"
  }
}

# Create a sentinel ledger entry so deletion denial can be verified
$sentinelPath = Join-Path $ledgerDir "sentinel.lock"
if (-not (Test-Path $sentinelPath)) {
  [System.IO.File]::WriteAllText($sentinelPath, "dkf-authority-ledger-sentinel`n", (New-Object System.Text.UTF8Encoding($false)))
}

$pubPem = (Get-Content -Raw -Path $pubKeyPath).Trim()
$policyObj = @{
  schemaVersion = "1.0.0"
  authorities = @(
    @{
      id = $AuthorityId
      kind = "ed25519"
      publicKey = $pubPem
      ledgerDirectory = $ledgerDir
    }
  )
}
$policyJson = $policyObj | ConvertTo-Json -Depth 6
# Write UTF-8 without BOM so Node.js JSON.parse succeeds cleanly
[System.IO.File]::WriteAllText($policyPath, $policyJson, (New-Object System.Text.UTF8Encoding($false)))

Invoke-Icacls @($policyPath, "/inheritance:r")
Invoke-Icacls @($policyPath, "/grant:r", "BUILTIN\Administrators:F", "NT AUTHORITY\SYSTEM:F", "$($ImplementationUser):R")

# Persist operator-controlled environment variables at Machine scope
[Environment]::SetEnvironmentVariable("DKF_EXECUTION_TRUST_POLICY_PATH", $policyPath, "Machine")
[Environment]::SetEnvironmentVariable("DKF_REQUIRE_CLEAN_GIT", "1", "Machine")

Write-Host "DKF v0.13.0 Independent Verification Authority provisioned at $AuthorityRoot" -ForegroundColor Green
Write-Host "  DKF_EXECUTION_TRUST_POLICY_PATH = $policyPath"
Write-Host "  Keys isolated at                = $keysDir (Administrators/SYSTEM only)"
Write-Host "  Replay ledger isolated at       = $ledgerDir (Administrators/SYSTEM only)"
