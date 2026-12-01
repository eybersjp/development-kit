# Independent Verification Authority Deployment (Windows & POSIX)

Development Kit v0.13.0 Engineering Assurance separates the **implementation agent workspace** from the **independently controlled verification authority** (trust policy, Ed25519 signing keys / GitHub OIDC attestation policy, durable replay ledger, and release approvals).

## Trust Boundary Architecture

| Component | Owner / OS Identity | Implementation Agent Access |
| --- | --- | --- |
| Implementation workspace | Developer / Agent user | Read / Write |
| Trust policy (`trust-policy.json`) | Authority service account / Admin | Read-only (no write/delete/replace) |
| Replay ledger (`authority-ledger/`) | Authority service account / Admin | No write/delete/rollback |
| Ed25519 signing private key | Authority service account / CI OIDC | **No access** |
| Release authorization bundle | Authority service account / Owner | Read-only |

## Windows Provisioning (Zero Additional Cost)

1. Create a dedicated local authority directory outside the repository, e.g. `C:\ProgramData\dkf-authority\`.
2. Provision `trust-policy.json` and `ledger\` under `C:\ProgramData\dkf-authority\`.
3. Restrict NTFS ACLs using `icacls` (requires Administrator once during setup):
   ```powershell
   icacls "C:\ProgramData\dkf-authority" /inheritance:r
   icacls "C:\ProgramData\dkf-authority" /grant:r "BUILTIN\Administrators:(OI)(CI)F"
   icacls "C:\ProgramData\dkf-authority" /grant:r "NT AUTHORITY\SYSTEM:(OI)(CI)F"
   icacls "C:\ProgramData\dkf-authority\trust-policy.json" /grant:r "$env:USERNAME:R"
   ```
4. Configure operator-controlled environment variables outside agent-writable files:
   - `DKF_EXECUTION_TRUST_POLICY_PATH=C:\ProgramData\dkf-authority\trust-policy.json`
   - `DKF_RELEASE_AUTHORIZATION_PATH=C:\ProgramData\dkf-authority\release-authorization.json`

## Verification

- Attempt to modify or delete `trust-policy.json` or `ledger\` as the non-admin implementation user; Windows must return `Access Denied`.
- Run `node scripts/verify-release-authorization.mjs --evidence "$env:DKF_RELEASE_AUTHORIZATION_PATH"` and confirm exit code `0` for an authorized candidate and non-zero for any modified or stale candidate.
