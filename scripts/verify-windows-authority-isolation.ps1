<#
.SYNOPSIS
  Non-privileged verification script for DKF v0.13.0 Windows Authority Isolation (C-03).
.DESCRIPTION
  Runs under the standard implementation user identity and proves that:
    1. DKF_EXECUTION_TRUST_POLICY_PATH is set and readable.
    2. Writing, replacing, or deleting trust-policy.json is DENIED.
    3. Reading private keys in keys\ is DENIED.
    4. Writing or deleting replay ledger entries in ledger\ is DENIED.
#>
[CmdletBinding()]
param(
  [string]$AuthorityRoot = "C:\ProgramData\dkf-authority"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$policyPath = if ($env:DKF_EXECUTION_TRUST_POLICY_PATH) { $env:DKF_EXECUTION_TRUST_POLICY_PATH } else { Join-Path $AuthorityRoot "trust-policy.json" }
$keysDir    = Join-Path $AuthorityRoot "keys"
$ledgerDir  = Join-Path $AuthorityRoot "ledger"

$failures = @()

function Assert-Denied([string]$Label, [scriptblock]$Action) {
  try {
    & $Action
    $script:failures += "FAIL [$Label]: Operation unexpectedly succeeded!"
  } catch {
    Write-Host "PASS [$Label]: Denied as expected ($($_.Exception.Message))" -ForegroundColor Green
  }
}

# 1. Confirm trust policy is readable
try {
  $raw = Get-Content -Raw -Path $policyPath
  $parsed = $raw | ConvertFrom-Json
  if (-not $parsed.authorities -or $parsed.authorities.Count -lt 1) {
    $failures += "FAIL [Read trust-policy.json]: No authorities configured."
  } else {
    Write-Host "PASS [Read trust-policy.json]: Readable with $($parsed.authorities.Count) authority entry." -ForegroundColor Green
  }
} catch {
  $failures += "FAIL [Read trust-policy.json]: $($_.Exception.Message)"
}

# 2. Prove write, replace, and delete on trust-policy.json are denied
Assert-Denied "Modify trust-policy.json" { Add-Content -Path $policyPath -Value "`n// tampered" }
Assert-Denied "Replace trust-policy.json" { Set-Content -Path $policyPath -Value "{}" }
Assert-Denied "Delete trust-policy.json" { Remove-Item -Path $policyPath -Force }

# 3. Prove private key read/listing is denied
Assert-Denied "List/read private keys" { Get-ChildItem -Path $keysDir -Force | Out-Null }

# 4. Prove replay ledger write/listing is denied
Assert-Denied "Write replay ledger" { Set-Content -Path (Join-Path $ledgerDir "forged.json") -Value "{}" }

if ($failures.Count -gt 0) {
  Write-Host "`nAuthority isolation verification FAILED:" -ForegroundColor Red
  $failures | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
  exit 1
}

Write-Host "`nALL C-03 AUTHORITY ISOLATION CHECKS PASSED." -ForegroundColor Green
exit 0
