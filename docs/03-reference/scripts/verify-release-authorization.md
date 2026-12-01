# `verify-release-authorization.mjs`

Verifies exact-commit and exact-tree release authorization before tag creation, npm publication, or GitHub Release publication.

## Usage

```bash
node scripts/verify-release-authorization.mjs --evidence <path-to-release-authorization.json>
```

## Behavior

- Measures authoritative `HEAD` commit SHA and `HEAD^{tree}` SHA via Git.
- Recomputes `evaluateReleaseGate` from underlying evidence (acceptance state, ordered CI matrix, staging smoke, production configuration readiness, verified rollback plan, and commit-bound Product Owner approval).
- Ignores caller-authored `verdict` or `authorized` flags and exits non-zero if any blocker remains.
