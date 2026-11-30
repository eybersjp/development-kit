# Engineering Assurance Edition — v0.13.0 target

Status: IN_PROGRESS. Baseline: 65240a5bca4f933d19bd089cad2414ab92775706 (package 0.12.1). No release authorized by this document.

## Scope and traceability
Preserve existing Development Contracts, nine-stage lifecycle, acceptance engine, evidence store, correction policy, gate profiles, execution broker, preview runtime, Control Center, and explicit consequential approvals. Introduce RELEASE verification before completion without invalidating existing persisted state. No paid services.

| ID | Required outcome | Status |
| --- | --- | --- |
| EA-01 | Match complete verification criterion set and immutable evidence policy to approved contract | Implemented; existing CI passed on Ubuntu and Windows (run 46348910415) |
| EA-02 | Bind acceptance evaluation to active run and contract identity | Implemented; existing CI passed on Ubuntu and Windows (run 46348910415) |
| EA-03 | Prevent caller-authored completion using persisted, recomputed verification and acceptance; legacy migration fails closed | Accepted on 4a30551; owner-supplied independent Antigravity review and ordered CI 46415389025 |
| EA-04 | Bind evidence to executed commands, results, tested tree and hashes; reject fabricated, failed, stale or replayed evidence | In progress; bounded contract input recorded |
| EA-05 | Stack-aware Definition of Done, requirement-to-test mapping and applicable independent roles | Outstanding |
| EA-06 | Protect tests, CI, requirement policy and approval boundaries from unauthorized weakening | Outstanding |
| EA-07 | Clean Linux then Windows CI, coverage, security, mutation, browser/API/database checks as applicable | Outstanding |
| EA-08 | Staging smoke, production configuration, rollback and release gate | Outstanding |
| EA-09 | Machine-readable and human-readable evidence certificate, commit-bound and reproducible | Outstanding |
| EA-10 | Extend existing Control Center with evidence-backed blockers and cross-repository assurance | Outstanding |
| EA-11 | Antigravity integration and actual installed-host enforcement verification | Outstanding |
| EA-12 | Adversarial defective application fixtures, full regression, consumer package, docs and version consistency | Outstanding |

## Initial source findings
Acceptance validates record shape and computed verdict, but did not bind complete criterion IDs, statements and evidence policy to the original contract. evaluateRun did not bind supplied verification run ID to the run being updated. Autopilot orchestration-result-gate currently accepts caller-supplied PASS/ACCEPTED strings and supports a legacy route without an active contract. Evidence trust inference currently uses caller-supplied type/flags; this is not execution provenance. Verification aliases collapse unit/integration/regression into generic test; distinguish required classes without breaking legacy contracts. Main branch reported unprotected. Existing CI runs Ubuntu and Windows in parallel; preserve checks while ordering new release gates.

## Acceptance and safeguards
All mandatory outcomes must have passing tests on the exact candidate revision. No skipped mandatory checks, unexplained scope omissions, fabricated results, or production release while blockers remain. Review test/CI modifications separately. Require explicit approved exceptions; use no paid dependencies. A local JSON hash alone is not a trust boundary: prefer protected CI and externally authenticated execution provenance. Maintain legacy compatibility only through explicit migration, never silent downgrade. Continue using existing bounded correction engine. Proposed targets: 100% required criteria and critical journeys verified, 80% general line and 90% critical branch coverage where meaningful, zero unresolved critical/high release blockers. Do not mistake coverage for correctness.

## Verification for first increment
Existing orchestration-core and orchestration-run-resume suites contain new adversarial cases. Run npm run release:validate and existing consumer smoke on both operating systems. Actual CI run [46348910415](https://github.com/eybersjp/development-kit/actions/runs/46348910415) completed successfully on Ubuntu and Windows for commit `acd72a371ebf941eef1ddddc9569773bb1e0e458`, including adversarial criterion and run-identity tests and the existing exact release command. This is evidence for EA-01/02 only; release remains blocked.

## EA-03 bounded implementation contract
Owner-approved scope is captured in `docs/engineering-assurance-ea03-contract.json` as input to the existing Development Contract constructor. Runtime contract generation/validation and red tests remain pending; this file is not itself an acceptance record. Documentation baseline CI run 46378158422 passed Ubuntu and Windows on 8ecb7139daa7099c82ba75aff9c8df62a3a48b05. EA-04 provenance remains mandatory; local persistence alone is not independent execution authentication.

EA-03 contract constructor test passed on Ubuntu and Windows in run 46384764781 at e59547f2658a40a2db19d19fcb097e06b498fc0f (actual logs confirm named test). Step 2 verified. Step 3 adds six adversarial tests for fabricated protected-stage completion and direct transition bypass; expected red results were observed in CI run 46393616973 on both Ubuntu and Windows (six missing-exception failures, 19 other tests passed per reliability suite). Step 3 verified.

## EA-03 step 4 candidate
Persist evaluation inputs by run state revision, validate the canonical contract/run binding, recompute acceptance from the persisted snapshot at protected transitions, and route direct transition and CLI calls through one gate. Unbound protected transitions fail closed; explicit legacy migration remains step 5. The prior permissive test expectations are replaced with rejection and a positive persisted-evidence lifecycle fixture; all six red assertions are preserved. CI and further adversarial coverage pending. Local records are not authenticated execution evidence (EA-04).

Step 4 first candidate CI 46401068826: all six adversarial assertions and Autopilot passed on both OS; exact release validation failed CFG-INT-06 because the new evidence gate ran before the existing configuration blocker diagnostic. Correction preserves that diagnostic and explicitly reloads/evaluates configuration authority at protected transitions, failing closed on unreadable registry. No existing assertions weakened. Retest pending.

## EA-03 step 5 migration candidate
Step 4 verified at 6b7231549038eb3abb74a5e955e3b920cb8166a5: both operating systems and exact release validation passed CI 46401849857. Step 5 introduces explicit CLI `--migrate-assurance` and matching runtime API, fresh persisted run requirement, migration revision compare-and-swap, preservation of old snapshots, invalidation of VERIFY through COMPLETE history, and fresh verification before protected completion. New workflows are marked assuranceVersion 1; old persisted workflow state requires migration. Pending decisions are not bypassed. CLI status identifies legacy workflows. Regression tests cover migration, history, replay, stale revisions, pending decisions and fresh evidence. Migration candidate passed both OS full release validation in CI 46406054076; EA-03 independent acceptance remains pending. Local evidence provenance remains EA-04.

## EA-03 steps 5–7 verification and ordering
At commit 64d15668d41bc9247b020910c95512494729b82f, CI [46406054076](https://github.com/eybersjp/development-kit/actions/runs/46406054076) completed successfully on Ubuntu (job 141804559049) and Windows (job 141804559550). Actual logs show all three migration tests, six original adversarial tests, configuration readiness and positive nine-stage lifecycle tests passed, including npm run release:validate. Step 5 verified; step 6 Ubuntu and step 7 Windows checks passed on this candidate, but the existing matrix ran concurrently. To satisfy the owner-mandated ordering, CI now uses explicit Ubuntu and dependent Windows jobs with identical existing checks, commands and timeouts; no check removed. Ordered candidate CI passed on both operating systems in run 46408493077 at 197ac2f97df8781815c0d37f4ff868e12846a486. Step 8 independent review remains required before EA-04 implementation. EA-04 still must authenticate execution and bind evidence to the tested tree.

## Step 8 review findings (2026-11-30)
Ordered CI [46408493077](https://github.com/eybersjp/development-kit/actions/runs/46408493077) passed Ubuntu job 141812929482 and dependent Windows job 141813224720, including exact release command. Steps 6/7 verified for that revision. Source review against EA03-AC01–06 found two additional gaps: VERIFY accepted PASS with pending mandatory verification classes, and an absent registry could hide required configuration dependencies. Corrective candidate enforces mandatory verification pending codes and contract-to-registry identity/requiredness; adds targeted tests including rejected CLI completion preserving persisted state. Existing tests unchanged. Further ordered CI and independent acceptance remain required. This is a source review by the implementing assistant, not a separately authenticated reviewer attestation. Execution provenance, review/approval authenticity and tested-tree binding remain EA-04/EA-06 scope. No release or EA-03 acceptance claimed.

## Step 8 acceptance and Step 9 commencement
The Product Owner submitted six independent Antigravity review artifacts on 2026-11-30. The reviewer worked in a fresh isolated checkout of `4a30551f7160bfaa5621c6074e39ffdb730cff96`; reported 11/11 mandatory commands, 30/30 adversarial scenarios, all six criteria PASS, no blocking EA-03 findings, and ACCEPTED. Reconciled criterion wording with the approved contract and independently confirmed GitHub CI 46415389025 (Ubuntu 141836644224, Windows 141836969321) passed. Step 8 is accepted on that candidate. See `docs/engineering-assurance-ea03-review-record.json` for provenance limitations and exact artifact hashes. The unsigned local attestation is not cryptographic proof or a GitHub reviewer identity; original local-path/session-bearing artifacts remain with the owner. EA-04 and EA-06 remain mandatory. Step 9 is cleared; `docs/engineering-assurance-ea04-contract.json` captures the bounded implementation scope. No release authorized.
