<#
.SYNOPSIS
  Idempotent Administrator provisioning script for the DKF v0.13.0 Independent Verification Authority on Windows.
.DESCRIPTION
  Creates C:\ProgramData\dkf-authority\ with isolated NTFS ACLs:
    - Administrators & SYSTEM: Full Control
    - Implementation user (-ImplementationUser): Read-only on trust-policy.json; NO access to keys\ or ledger\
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

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "This script must be executed in an elevated Administrator PowerShell session."
}

$keysDir   = Join-Path $AuthorityRoot "keys"
$ledgerDir = Join-Path $AuthorityRoot "ledger"
$policyPath = Join-Path $AuthorityRoot "trust-policy.json"
$pubKeyPath = Join-Path $keysDir "$AuthorityId.pub.pem"
$privKeyPath = Join-Path $keysDir "$AuthorityId.priv.pem"

foreach ($dir in @($AuthorityRoot, $keysDir, $ledgerDir)) {
  if (-not (Test-Path $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
}

# Generate Ed25519 key pair once (idempotent) using Node.js crypto
if (-not (Test-Path $privKeyPath) -or -not (Test-Path $pubKeyPath)) {
  $nodeScript = @"
const fs = require('node:fs');
const { generateKeyPairSync } = require('node:crypto');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
fs.writeFileSync(process.argv[1], privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
fs.writeFileSync(process.argv[2], publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o644 });
"@
  node -e $nodeScript $privKeyPath $pubKeyPath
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
Set-Content -Path $policyPath -Value $policyJson -Encoding UTF8

# Lock down NTFS ACLs (idempotent)
icacls $AuthorityRoot /inheritance:r | Out-Null
icacls $AuthorityRoot /grant:r "BUILTIN\Administrators:(OI)(CI)F" "NT AUTHORITY\SYSTEM:(OI)(CI)F" | Out-Null

# Grant implementation user traverse on root and read-only on trust-policy.json ONLY
icacls $AuthorityRoot /grant "$($ImplementationUser):(NP)(RX)" | Out-Null
icacls $policyPath /inheritance:r | Out-Null
icacls $policyPath /grant:r "BUILTIN\Administrators:F" "NT AUTHORITY\SYSTEM:F" "$($ImplementationUser):R" | Out-Null

# Explicitly deny implementation user access to private keys and replay ledger
icacls $keysDir /inheritance:r | Out-Null
icacls $keysDir /grant:r "BUILTIN\Administrators:(OI)(CI)F" "NT AUTHORITY\SYSTEM:(OI)(CI)F" | Out-Null
icacls $ledgerDir /inheritance:r | Out-Null
icacls $ledgerDir /grant:r "BUILTIN\Administrators:(OI)(CI)F" "NT AUTHORITY\SYSTEM:(OI)(CI)F" | Out-Null

# Persist operator-controlled environment variables at Machine scope
[Environment]::SetEnvironmentVariable("DKF_EXECUTION_TRUST_POLICY_PATH", $policyPath, "Machine")
[Environment]::SetEnvironmentVariable("DKF_REQUIRE_CLEAN_GIT", "1", "Machine")

Write-Host "DKF v0.13.0 Independent Verification Authority provisioned at $AuthorityRoot" -ForegroundColor Green
Write-Host "  DKF_EXECUTION_TRUST_POLICY_PATH = $policyPath"
Write-Host "  Keys isolated at                = $keysDir (Administrators/SYSTEM only)"
Write-Host "  Replay ledger isolated at       = $ledgerDir (Administrators/SYSTEM only)"
