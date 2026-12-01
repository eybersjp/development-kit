<#
.SYNOPSIS
  Non-privileged verification script for DKF v0.13.0 Windows Authority Isolation (C-03).
.DESCRIPTION
  Runs under the standard implementation user identity and proves with explicit UnauthorizedAccessException checks that:
    1. DKF_EXECUTION_TRUST_POLICY_PATH is set and parses as valid UTF-8 JSON without BOM.
    2. Writing, replacing, or deleting trust-policy.json is DENIED (UnauthorizedAccessException).
    3. Direct reading of the private key file in keys\ is DENIED (UnauthorizedAccessException).
    4. Writing to or deleting from replay ledger\ is DENIED (UnauthorizedAccessException).
#>
[CmdletBinding()]
param(
  [string]$AuthorityRoot = "C:\ProgramData\dkf-authority",
  [string]$AuthorityId = "dkf-local-authority"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$policyPath   = if ($env:DKF_EXECUTION_TRUST_POLICY_PATH) { $env:DKF_EXECUTION_TRUST_POLICY_PATH } else { Join-Path $AuthorityRoot "trust-policy.json" }
$privKeyPath  = Join-Path (Join-Path $AuthorityRoot "keys") "$AuthorityId.priv.pem"
$ledgerDir    = Join-Path $AuthorityRoot "ledger"
$sentinelPath = Join-Path $ledgerDir "sentinel.lock"

$failures = @()

function Assert-AccessDenied([string]$Label, [scriptblock]$Action) {
  try {
    & $Action
    $script:failures += "FAIL [$Label]: Operation unexpectedly succeeded!"
  } catch [System.UnauthorizedAccessException] {
    Write-Host "PASS [$Label]: UnauthorizedAccessException as expected." -ForegroundColor Green
  } catch {
    if ($_.Exception -is [System.UnauthorizedAccessException] -or $_.Exception.InnerException -is [System.UnauthorizedAccessException] -or $_.CategoryInfo.Reason -eq "UnauthorizedAccessException") {
      Write-Host "PASS [$Label]: Access denied as expected." -ForegroundColor Green
    } else {
      $script:failures += "FAIL [$Label]: Unexpected error type $($_.Exception.GetType().FullName): $($_.Exception.Message)"
    }
  }
}

# 1. Confirm trust policy is readable and valid UTF-8 without BOM
try {
  $bytes = [System.IO.File]::ReadAllBytes($policyPath)
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    $failures += "FAIL [Read trust-policy.json]: File contains UTF-8 BOM."
  } else {
    $strictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
    $parsed = $strictUtf8.GetString($bytes) | ConvertFrom-Json
    if (-not $parsed.authorities -or $parsed.authorities.Count -lt 1) {
      $failures += "FAIL [Read trust-policy.json]: No authorities configured."
    } else {
      Write-Host "PASS [Read trust-policy.json]: Readable UTF-8 (no BOM) with $($parsed.authorities.Count) authority entry." -ForegroundColor Green
    }
  }
} catch {
  $failures += "FAIL [Read trust-policy.json]: $($_.Exception.Message)"
}

# 2. Prove write, replace, and delete on trust-policy.json are denied
Assert-AccessDenied "Modify trust-policy.json"  { [System.IO.File]::AppendAllText($policyPath, "`n// tampered") }
Assert-AccessDenied "Replace trust-policy.json" { [System.IO.File]::WriteAllText($policyPath, "{}") }
Assert-AccessDenied "Delete trust-policy.json"  { [System.IO.File]::Delete($policyPath) }

# 3. Prove direct private key read is denied
Assert-AccessDenied "Read private key file" { [System.IO.File]::ReadAllText($privKeyPath) | Out-Null }

# 4. Prove replay ledger write and delete are denied
Assert-AccessDenied "Write replay ledger"  { [System.IO.File]::WriteAllText((Join-Path $ledgerDir "forged.json"), "{}") }
Assert-AccessDenied "Delete replay ledger" { [System.IO.File]::Delete($sentinelPath) }

if ($failures.Count -gt 0) {
  Write-Host "`nAuthority isolation verification FAILED:" -ForegroundColor Red
  $failures | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
  exit 1
}

Write-Host "`nALL C-03 AUTHORITY ISOLATION CHECKS PASSED." -ForegroundColor Green
exit 0
