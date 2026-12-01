# Development Kit Project Memory

## Published Baseline

- **Current published release candidate:** v0.11.2 (1 October 2026).
- **Package version:** 0.11.2.
- **Core lifecycle:** `UNDERSTAND → DEFINE → DESIGN → PLAN → IMPLEMENT → VERIFY → REVIEW → SIMPLIFY → COMPLETE`.
- **Public command surface:** 16 workflow commands.
- **Engineering skills:** 48.
- **Primary position:** DKF is the reliability control plane for agentic software development — **AI can write it. DKF proves it.**

## v0.11.2 Reliability Controls

- Development Contracts with authoritative-source fingerprints.
- Independent verification and deterministic `BLOCKED / PENDING / ACCEPTED` acceptance.
- Required-control/reviewer coverage, architecture-drift detection and source-staleness protection.
- Execution-safety and blast-radius controls with preserved human approval gates.
- Bounded correction and canonical artifact reconciliation.
- DKF Design Authority and `design.md` governance.
- DK Intelligence & Memory and DK Control Center.
- Numbered Decision Interface and structured suggestion promotion.
- **Secrets & Configuration Readiness Gate** (v0.11.0): fail-closed configuration handling, zero-credential AI-context exposure, Git tracking protection and release blocking for unresolved release-critical configuration.
- **Live UI Preview & Visual Verification** (v0.11.1): UI-context preview arming, declared dev-server start/reuse, provider-neutral browser opening, ownership-safe shutdown and VERIFY-stage browser evidence.
- **Token & Context Efficiency Hardening** (v0.11.1): section-aware source materialization, token profiles, compact role contexts and CI token budgets.

## Integrated Post-v0.11.1 Mainline Work

### Development Modes

Integrated through PR #53; Issue #50 is completed.

- Modes: Rapid, Balanced, Specification-Driven, Documentation-Driven and Maintenance & Evolution.
- Project mode state is revisioned, persisted and explicitly change-controlled.
- Mode policy affects specification/artifact/planning depth but cannot weaken mandatory DKF controls.
- New Development Contracts bind an immutable mode snapshot and fingerprint; later mode changes affect future contracts only.
- Historical pre-v0.11 PRs #42/#43 are archival evidence and must not be merged directly.
- Final PR #53 validation passed the full Ubuntu and Windows `npm run release:validate` matrix.

### IDEA Authority Hardening

Integrated through PR #54; Issue #51 is completed.

- Requirements carry explicit provenance: USER_STATED, USER_CONFIRMED, AI_PROPOSED, RESEARCH_DERIVED or ASSUMED.
- Authoritative requirement/question/scope/design/approval transitions require explicit Product Owner authority.
- IDEA presents one persisted numbered interaction at a time and requires its exact fingerprint for consumption.
- Discovery uses journal-first, hash-chained persistence with safe restart recovery and corruption fail-closed behavior.
- Interaction consumption uses hash-chained receipts to prevent replay.
- Design applicability/disposition is Product Owner-bound; caller-supplied mock authority state is not accepted.
- Canonical `docs/01-concept/idea-brief.md` approval is bound to exact artifact, discovery and design fingerprints.
- Direct edits, stale source changes, replay attempts and authority-chain corruption invalidate or block progression.
- Historical PR #35 is archival behavioral evidence and must not be merged directly.
- Final PR #54 validation passed the full Ubuntu and Windows `npm run release:validate` matrix, including the dedicated IDEA adversarial suite.

## Repository Reconciliation

- Historical draft PRs #12, #35, #42 and #43 are closed and preserved only as archival evidence.
- Production-readiness Issue #44 is closed as superseded by the v0.11.1 release.
- Development Modes Issue #50 and IDEA Authority Issue #51 are completed and closed.
- Canonical README, strategy, roadmap, release notes and changelog distinguish **published v0.11.1** from post-release functionality integrated on `main`.
- GitHub Actions are maintained on the current major versions identified by repository dependency automation to avoid deprecated action runtimes.
- Remote historical branches may remain until branch refs are explicitly deleted; their existence is not authority for current implementation state.

## Release Discipline

- Green automated tests alone do not authorize publication.
- Do not claim post-v0.11.1 mainline functionality is published until version, tag, GitHub Release and package publication gates are explicitly completed.
- After any release-impacting change, run the full release-validation/package-consumer gates on the final merge base and verify the published distribution.

## Scale, Context & Iteration — Phase 0/1 Baseline (7 October 2026)

- Phase 0/1 analysis is isolated on draft PR #59 / branch `analysis/scale-context-iteration-phase01`; no production runtime behaviour or package version has been changed.
- Live repository baseline is **v0.11.2** at main commit `62badbf7d0abee3344b1f5db2b2fbc876cf004e2`. The earlier `v0.11.0` proposal collides with released history; repository SemVer policy supports **v0.12.0** as the recommended feature-release target.
- Existing Token & Context Efficiency Hardening must be extended, not rebuilt. Current section-aware source delivery achieved 81.89% / 94.59% / 92.53% source-token reduction in representative single-package / multi-package / calculation-heavy fixtures.
- Current state persistence still creates immutable per-transition micro-files. A 26-revision Autopilot fixture produced 26 revision files + 1 pointer file (17,537 bytes), before counting per-run orchestration revisions and other DKF state.
- Current gate selection is risk/security/design aware but has no first-class engineering/numerical domain profile. The calculation-heavy fixture still resolved only specification + tests + code review.
- Current runtime does not centrally measure provider tokens, repository file reads, repository orientation scans, host agent invocations, or host tool calls. These remain unavailable rather than estimated.
- Cross-platform token-audit output differs because the chars/4 estimator counts checkout line endings; future Cost Observatory comparisons should normalize line endings while preserving historical regression compatibility.
- Phase 0/1 baseline CI passed the full Ubuntu + Windows matrix in GitHub Actions run `37618731275`.
- Canonical evidence: `docs/04-architecture/dkf-scale-context-iteration-phase01-baseline.md`.
- Next lifecycle action: reconcile the approved Scale, Context & Iteration specification with the measured baseline, then enter DEFINE/DESIGN/PLAN. Do not begin production implementation before the validated PLAN.

## Scale, Context & Iteration — Phase 2 (7 October 2026)

- Phase 2 is complete on draft PR #59 / branch `analysis/scale-context-iteration-phase01`; no production runtime implementation or package-version change has been made.
- Reconciled target release: **Development Kit v0.12.0 — Scale, Context & Iteration**.
- General-purpose architecture is locked: DKF core provides generic mechanisms; project-specific/domain rules live in project configuration, adapters, fixtures, or verification extensions. No app- or industry-specific business logic belongs in DKF core.
- Canonical terminology: **Verification Extension SDK** replaces the provisional “Domain Verification SDK”.
- Workspace targets use arbitrary project-defined IDs; examples such as web/mobile/database/calculations are non-authoritative examples only. Routing is capability/configuration driven.
- Phase 2 artifacts:
  - `docs/04-architecture/dkf-scale-context-iteration-v0.12-specification.md`
  - `docs/04-architecture/dkf-scale-context-iteration-v0.12-technical-design.md`
  - `docs/04-architecture/dkf-scale-context-iteration-v0.12-implementation-plan.md`
  - `docs/04-architecture/dkf-scale-context-iteration-v0.12-plan-model.json`
  - `docs/04-architecture/dkf-scale-context-iteration-phase02-validation.md`
- Deterministic PLAN result: `valid: true`, 10 tasks, 9 declared dependency edges, all required logical resources owned exactly once, all `DKF-120-AC-001` through `DKF-120-AC-040` criteria covered, `issues: []`.
- PLAN validation passed on Ubuntu and Windows in GitHub Actions run `37659800053`, together with the existing release-validation matrix.
- Approved execution order:
  `T01 Cost Observatory -> T02 Workspace Target Engine -> T03 Execution Capsules & Context Cache -> T04 State Engine V2 -> T05 Lifecycle Instances -> T06 Discovery & Controlled Re-entry -> T07 Generic Gate Profiles -> T08 Verification Extension SDK -> T09 Complexity Delta Guard -> T10 Control Center + Comparative Release Validation`.
- Next lifecycle action: create the Development Contract for **DKF120-T01 — Cost Observatory** from the Phase 0/1 baseline, v0.12 specification, technical design, and validated PLAN. Production implementation starts only under that contract.

## Scale, Context & Iteration — Phase 3 / T01 (7 October 2026)

- **DKF120-T01 — Cost Observatory is accepted for progression** on branch `feature/v0.12-cost-observatory`.
- Development Contract: `INC-DKF120-T01`, schema 1.2.0, final observed source fingerprint `sha256:5a89b0c0dd841d09cfcbf465ffc36c4c0e768574282c4c94aa389d713231f661`, risk 2, stale=false.
- T01 criteria: `DKF-120-AC-001`, `002`, `003`, `033`.
- Final derived gates: specification + tests; code-reviewer; no specialist control domain; no human approval; no configuration-readiness dependency.
- Implemented generic runtime: `runtime/orchestration/cost-observatory.mjs` + `schemas/cost-record.schema.json`.
- Cost records use newline-normalised logical context measurement, optional provider token observations, null for unavailable host/provider metrics, explicit DKF-controlled counters, elapsed time, append-only `.development-kit/telemetry/cost-records.jsonl`, and baseline/current comparison.
- No application-specific or industry-specific logic is present. T01 remains host/provider independent.
- Focused Cost Observatory suite: 9/9 PASS on Ubuntu; T01 gate PASS on Windows.
- Final full CI for validated T01 head `3b6164dc67a6ceb98ca43e971c2b4636a6c95aa3`: GitHub Actions run `37665136625`, Ubuntu PASS + Windows PASS, including exact `release:validate`.
- Correction history is preserved:
  - `REV-T01-001`: volatile acceptance timestamp test assertion corrected.
  - `REV-T01-002`: no-credentials architectural boundary moved out of `securityConstraints` so derived gates match the approved PLAN; no actual security gate was bypassed.
- Canonical evidence:
  - `docs/04-architecture/dkf-cost-observatory-t01-review.md`
  - `docs/04-architecture/dkf-scale-context-iteration-phase03-t01-validation.md`
- v0.12.0 is still unreleased; package version remains 0.11.2 and no merge/publish/release is authorised by T01 acceptance.
- Next validated increment: **DKF120-T02 — Workspace Target Engine**. Create a new Development Contract before implementation.

## Scale, Context & Iteration — Phase 4 / T02 (7 October 2026)

- **DKF120-T02 — Workspace Target Engine is accepted for progression** on branch `feature/v0.12-workspace-target-engine`.
- T02 Development Contract: `INC-DKF120-T02`, schema 1.3.0, observed source fingerprint `sha256:80af00ee728b98a0055e9971272d8fc3d6f436c32a6a040109f4e5ffde27bbf2`, risk 2, stale=false.
- T02 acceptance criteria: `DKF-120-AC-004`, `005`, `006`, `007`, `039`.
- Final derived gates: specification + tests; code-reviewer; no specialist control domain; no human approval; no configuration-readiness dependency.
- T02 bootstrap rule: the T02 contract itself is intentionally unbound to workspace targets because it creates the Workspace Target Engine. Target-aware contracts after T02 may bind targets normally.
- New canonical project-local registry: `.development-kit/workspace.json`, Workspace Target Registry schema v1.
- Workspace targets are fully project-defined: arbitrary safe IDs, relative paths, descriptive kind, dependencies, commands, capabilities, verification commands, and opaque adapter metadata.
- DKF core routing is capability/configuration-driven. Target names and `kind` are never dispatch policy.
- Engine provides direct dependencies, reverse dependants, dependency closure, affected closure, verification closure, command resolution, generic repository-boundary discovery, and single-root fallback.
- Invalid paths, unknown target dependencies, and dependency cycles fail closed.
- Development Contract schema advances to **1.3.0** with optional `workspaceTargets` binding: registry path/fingerprint + primary/affected/verification targets. Existing supported schema versions remain readable.
- Workspace-registry fingerprint participates in normal contract staleness. Final integration proof confirms registry drift converts a previously `ACCEPTED` target-aware contract to `BLOCKED` through the existing `STALE_CONTRACT` path.
- Focused Workspace Target Engine suite on implementation head `94a10a77d38bdeba57ee398cb533b2d1409afc5c`: 14/14 PASS.
- Full implementation CI: GitHub Actions run `37668415974`, Ubuntu PASS + Windows PASS, including the T02 gate and exact `release:validate`.
- Correction history preserved:
  - `REV-T02-001`: orchestration regression test stopped pinning obsolete Development Contract schema 1.2.0.
  - `REV-T02-002`: required reference documentation was added for the T02 contract-generator script.
  - `REV-T02-003`: Configuration Readiness integration test stopped pinning obsolete schema 1.2.0.
  - `REV-T02-004`: acceptance-path hardening added to prove workspace-registry drift blocks deterministic acceptance.
- Canonical T02 evidence:
  - `docs/04-architecture/dkf-workspace-target-engine-t02-review.md`
  - `docs/04-architecture/dkf-scale-context-iteration-phase04-t02-validation.md`
- DKF remains general-purpose: no application-specific or industry-specific target semantics entered core.
- v0.12.0 is still unreleased; package version remains 0.11.2; no merge, tag, publish, or release is authorised by T02 acceptance.
- Next validated increment: **DKF120-T03 — Execution Capsules & Context Cache**. T03 must receive its own Development Contract before implementation and should use target binding where applicable.

## Scale, Context & Iteration — Phase 5 / T03 (7 October 2026)

- **DKF120-T03 — Execution Capsules & Context Cache is accepted for progression** on branch `feature/v0.12-execution-capsules-context-cache`.
- T03 Development Contract: `INC-DKF120-T03`, schema 1.3.0, risk 3, stale=false.
- Observed T03 source fingerprint: `sha256:db93ea4d721808aa351bfedffb17d5b65ad6defca34b8322089a18d742602baf`.
- T03 is target-aware and binds `dkf-framework` as primary/affected/verification target against workspace registry fingerprint `sha256:b5c3d286ab2b1b65c68e9ac17fbb6f45698986449ffb2129fa4666eff60f9c3e`.
- T03 acceptance criteria: `DKF-120-AC-008`, `009`, `010`, `011`, `035`.
- Risk-3 derived gates: specification + tests; architecture-reviewer; code-reviewer; security-reviewer; security control domain; no human consequential-action approval.
- New runtime primitives:
  - `runtime/orchestration/context-cache.mjs`
  - `runtime/orchestration/execution-capsule.mjs`
  - Execution Capsule schema v1
  - Context Cache Entry schema v1.
- Canonical cache acceleration area: `.development-kit/cache/context/`. It is disposable, rebuildable acceleration state and is never canonical project/business/specification authority.
- Execution Capsules are deterministic reference manifests. They carry contract/task/run/lifecycle references; authoritative source paths/selectors/fingerprints without copied source content; target binding; context-cache fingerprints; compact target facts; relevant file/test fingerprints; target/dependency delta; upstream accepted-task references; verified runtime facts with provenance; and future gate/profile references.
- Runtime facts in capsules are explicitly `non-authoritative-observation`.
- `buildContextPackage()` remains the authoritative role-context constructor. With a fresh capsule it still independently re-reads authoritative sources, checks whole-file fingerprints, and uses existing section-aware materialisation; repository reorientation may come from the validated capsule.
- Capsule-aware isolation metadata distinguishes `authoritativeSourcesReRead=true`, `repositoryReRead=false`, `repositoryContextFromCapsule=true`, and `capsuleFreshnessVerified=true`.
- Deterministic invalidation covers Development Contract/source drift, workspace authority drift, selected-target structural changes, relevant file/test content, persisted Configuration Readiness registry state, missing/changed/corrupt cache entries, and future gate-profile revision input.
- Present changed files are automatically added to the relevant-file fingerprint set so a caller cannot accidentally omit changed content from invalidation.
- Changes in an unrelated unselected target do not invalidate an unrelated target-scoped capsule when contract/workspace authority remains unchanged.
- Cache deletion/corruption causes a safe miss/rebuild; an old capsule referencing missing/stale cache state is rejected rather than trusted.
- Security hardening confines low-level cache reads/writes to `.development-kit/cache/context/`, rejects relevant/changed-file symlink reads, realpath-checks project boundaries, validates cache-entry integrity before capsule creation, and fails closed on stale/tampered cache state.
- T03 correction history:
  - `REV-T03-001`: absent Configuration Readiness state originally included a synthetic changing timestamp and caused perpetual false cache misses; fixed by fingerprinting only the persisted registry file when present, absence = stable null.
  - `REV-T03-002`: cache semantic identity originally included `createdAt`; timestamp removed from semantic fingerprint while retained as audit metadata.
  - `REV-T03-003`: present changed files are now automatically unioned into relevant invalidation inputs.
  - `REV-T03-004`: cache I/O and repository-path security boundaries hardened.
  - `REV-T03-005`: capsule creation now validates supplied cache-entry integrity directly.
- Focused T03 suite on reviewed implementation head `765a64a577238d73169fc9ae91bb8697a76ded6d`: **19/19 PASS**.
- Implementation CI: GitHub Actions run `37672806212`, Ubuntu PASS + Windows PASS, focused T03 gate PASS on both, exact `release:validate` PASS on both.
- T03 focused two-target Cost Observatory evidence:
  - logical context bytes: 9,591 -> 7,053 (**26.46% reduction**);
  - estimated context tokens: 2,398 -> 1,764 (**26.44% reduction**);
  - target-orientation scans: 2 -> 1 (**50.00% reduction**);
  - current comparison used cache hit=1, miss=0.
- These are focused T03 fixture measurements only. They do **not** claim the final v0.12 release objectives (>=40% repeated context reduction, >=60% redundant repository-read reduction, >=70% repeated full orientation reduction) are achieved; release-wide validation remains later work.
- Canonical T03 evidence:
  - `docs/04-architecture/dkf-execution-capsule-t03-review.md`
  - `docs/04-architecture/dkf-scale-context-iteration-phase05-t03-validation.md`
- Architecture/code/security/security-control review verdicts: PASS; unresolved Critical 0, Major 0, Minor 0.
- DKF remains general-purpose and provider/host/domain neutral. No application-specific cache or capsule semantics entered core.
- v0.12.0 remains unreleased; package version remains 0.11.2; T03 acceptance does not merge to `main`, tag, publish, or release.
- Next validated increment: **DKF120-T04 — State Engine V2**. T04 requires its own Development Contract before production implementation.


## Engineering assurance upgrade (2026-11-30)
Owner approved the full evidence-driven engineering assurance direction. Actual main package baseline is 0.12.1 at 65240a5bca4f933d19bd089cad2414ab92775706. Target 0.13.0, not released. Track requirements and outstanding work in docs/engineering-assurance-v013.md; do not mark complete until all gates pass. Initial branch changes bind verification criterion policy and run identity. Independent GitHub CI run 46348910415 passed on Ubuntu and Windows for acd72a371ebf941eef1ddddc9569773bb1e0e458, including adversarial tests and the existing release validation command. EA-03 through EA-12 remain outstanding. Preserve no-paid-service constraint and existing approvals.

EA-03: bounded contract input committed under docs/engineering-assurance-ea03-contract.json; runtime validation and adversarial red tests pending. Documentation baseline CI 46378158422 passed both OS environments. No EA-03 acceptance claimed.

EA-03 step 2 verified: named runtime contract test passed both OS jobs in CI 46384764781 at e59547f2658a40a2db19d19fcb097e06b498fc0f. Step 3 adversarial tests added; expected baseline failures pending CI. Release blocked.

- EA-03 step 3 red evidence: CI 46393616973 on eb31354166cac0b592356c3830b905ad3ab7ebf0, six expected missing-exception failures on each OS. Step 4 candidate persists revision-bound evaluation inputs and recomputes protected transitions through the shared API/CLI gate. Positive lifecycle fixture uses persisted contract/evaluation. CI pending; explicit migration and provenance still outstanding.

- EA-03 step 4 candidate 2971321f520a336f7c21939f7f2c6c50c5d11d0d: CI 46401068826 confirms all six red tests now pass on both OS, but exact release command failed CFG-INT-06. Correction preserves blocker precedence and explicitly evaluates persisted configuration registry; retest required. Step 5 not authorized to advance until step 4 verification passes.

- EA-03 step 4 independently verified: CI 46401849857 at 6b7231549038eb3abb74a5e955e3b920cb8166a5 passed Ubuntu and Windows exact release commands. Step 5 explicit legacy migration candidate implements fresh run requirement, protected-stage rewind, prior revision retention, optimistic concurrency, legacy blocking and API/CLI tests. Verification pending; EA-03 remains unaccepted.

- EA-03 step 5 verified: 64d15668d41bc9247b020910c95512494729b82f, CI 46406054076, Ubuntu 141804559049 and Windows 141804559550 full exact release commands and migration/adversarial/configuration/positive lifecycle tests passed. Steps 6/7 checks passed in concurrent baseline matrix. CI changed to explicit Ubuntu then dependent Windows jobs, retaining all commands and job names; ordered verification pending. Do not mark EA-03 accepted before step 8 review.

- Steps 6/7 ordered CI 46408493077 passed at 197ac2f97df8781815c0d37f4ff868e12846a486 (Ubuntu 141812929482, Windows 141813224720). Step 8 source review identified outstanding mandatory verification and missing contract configuration registry entries; corrective gate and three regression tests committed. Ordered CI and separate independent acceptance still required. No release.

- Step 8 EA-03 accepted on 4a30551f7160bfaa5621c6074e39ffdb730cff96: owner-supplied separate Antigravity review, six criteria PASS, 11/11 commands and 30/30 adversarial scenarios reported passing; independent GitHub CI 46415389025 confirmed. Evidence record includes artifact hashes and explicitly unsigned/local-review limitations. EA-04 contract input recorded; Step 9 in progress. No release or merge authorized.

- EA-04 implementation started: domain-separated Ed25519 execution receipt verifier, exact context/command/tree/time/output binding and adversarial tests wired into evidence validation. Trust-anchor provisioning, isolated execution/signing, challenge lifecycle, durable replay protection, and persisted acceptance integration remain outstanding. No claim of authenticated runtime evidence until those are implemented and verified.

- EA-04 first receipt increment verified by ordered CI 46428435918 (17 receipt tests on each OS). Second increment adds durable single-use challenge and execution-ID ledger, pinned authority key and issued-binding/expiry verification, seven regression tests; independent authority-owned storage and real authority integration still mandatory. CI pending; EA-04 not accepted.

- EA-04 ledger verified in ordered CI 46430412545; actual GitHub checkout was PR merge ref, not candidate HEAD. Corrected exact-head checkout and pre-test tree measurement on both runners, added fixed-origin GitHub CI observation adapter and 14 tests. Observation is not an authenticated command receipt; external trust anchor, signing authority, broker/acceptance integration and merge-tree checks remain outstanding. CI pending. No release.

- EA-04 external CI observation/exact checkout verified in ordered CI 46433012085, both runners measured candidate c3581d8f... and tree 18280a3e...; all 14 new tests passed. Added keyless GitHub attestation receipt verification and challenge-ledger integration, six local fixture tests. Genuine external attestation issuance and trusted workflow provisioning remain mandatory; fixture tests do not establish authenticity. CI pending.

- EA-04 keyless verifier/ledger increment verified in ordered CI 46434213136, six fixture tests on both OS. Added separate real GitHub OIDC attestation smoke with challenge/sign/verify jobs, pinned actions and replay test. Signer executes only fixed node --version, no candidate checkout; read-only verifier exercises DKF. Public smoke metadata only; no release. Pending actual smoke and CI results.

- EA-04 genuine smoke 46435262752 and ordered full CI 46435262711 passed; attestation 74097542 verified via native GitHub and DKF with replay rejection. Broker request boundary added: exact command, criterion/class/environment, persisted contract/run and proposed Git binding; local results explicitly unauthenticated. Five regression tests. Transport, trusted independent policy and mandatory acceptance enforcement remain outstanding; CI pending.

- EA-04 remediation (`54025e3`) passed ordered CI 46458146432 (Ubuntu 141986679653, Windows 141987260515).
- EA-05 Codex remediation (`301a430`) wired DoD enforcement into `acceptance-engine.mjs` and closed all 5 findings (built-in profile override, mistyped exceptions, unmapped criteria, anonymous reviewers, acceptance wiring).
- EA-06 implemented (`runtime/orchestration/policy-guard.mjs` + `scripts/policy-guard.test.mjs`, wired into `assurance:ea06:test` and `release:validate`): protects CI workflows, test suites, and policy manifests from unauthorized weakening/deletion and rejects self-approval.
- EA-07 implemented (`runtime/orchestration/ci-verification-matrix.mjs` + `scripts/ci-verification-matrix.test.mjs`, wired into `assurance:ea07:test` and `release:validate`): enforces Linux-before-Windows CI ordering, exact commit/tree binding, coverage thresholds (80/90), and applicable security/mutation/browser/api/database checks.
- EA-08 implemented (`runtime/orchestration/release-gate.mjs` + `scripts/release-gate.test.mjs`, wired into `assurance:ea08:test` and `release:validate`): enforces staging smoke commit/tree freshness, production configuration readiness, verified rollback plan, and commit-bound owner release approval.
- EA-09 implemented (`runtime/orchestration/evidence-certificate.mjs` + `scripts/evidence-certificate.test.mjs`, wired into `assurance:ea09:test` and `release:validate`): generates reproducible, commit/tree-bound machine-readable JSON and human-readable Markdown evidence certificates with tamper detection.
- EA-10 implemented (`runtime/control-center/assurance-view.mjs` + `scripts/control-center-assurance.test.mjs`, wired into `assurance:ea10:test` and `release:validate`): aggregates evidence-backed cross-repository assurance status and blockers from verified certificates, failing closed on tampered/missing certificates.
- EA-11 implemented (`scripts/antigravity-assurance-enforcement.test.mjs`, wired into `assurance:ea11:test` and `release:validate`): verifies `install-antigravity.mjs --project` deploys v0.13 assurance runtime and enforces fail-closed gates on an actual installed host.
- Windows hard-link test precision defect (`scripts/validate-platform-templates.test.mjs` test 26) root-caused to 64-bit NTFS `ino` precision loss in `statSync` without `{ bigint: true }`, fixed in `42e5d1721acc113150559fefe831b6b39907ae3c`, verified by 5/5 local Windows runs, ordered CI `46471377909` (Ubuntu `142033811151`, Windows `142034223061`), and independent Codex review (`gpt-6.2-sol`, PASS).
- Mandatory enforcement hardening (`0c7179f073bd8d2cade1a41171aac15b81a699de`) passed ordered CI `46473854001` (Ubuntu `142042618617`, Windows `142043045712`).
- Independent Codex (`gpt-6.2-sol`) authored `scripts/v013-independent-adversarial.test.mjs` (SHA-256 `D13497BFA223F8AC1FC7DA7BB8EAA8782639C3ECFB68E76FE3023AC398785236`), verified in ordered CI `46482659631` on `fbedecf` (8/8 PASS).
- Independent Codex (`gpt-6.2-sol`) authored part-2 suite `scripts/v013-independent-adversarial-part2.test.mjs` (SHA-256 `5674BA6F7E8E3DD2705AE938897A7251BA2FAED1D32FD8E90D1BFCA4ECE5F769`), verified in ordered CI `46583276936` on `c748073` (14/14 PASS).
- Independent Codex (`gpt-6.2-sol`) authored part-3 suite `scripts/v013-independent-adversarial-part3.test.mjs` (SHA-256 `8178FAFA4B4D73234117B92CD307BF64E00BB7FEAD0E394F2AB436820F15AA1B`), verified in ordered CI `46590105638` on `52ab616` (17/17 PASS).
- Independent Codex (`gpt-6.2-sol`) authored part-4 suite `scripts/v013-independent-adversarial-part4.test.mjs` (SHA-256 `661036E83DB8C15DE43433F361F774CC0D3DD556268F34A1CB24C3934FB6B8AA`), verified in ordered CI `46594131830` on `86e128a` (21/21 PASS).
- Fixed first-time release sequence (`a084adc`), verified in ordered CI `46597016297` (Ubuntu `142468535966`, Windows `142468869491`).
- Unified single shared authenticated release verifier `verifyAuthenticatedReleaseAuthorization` in `runtime/orchestration/release-gate.mjs` consumed by Autopilot `RELEASE`, `COMPLETE`, `publish.yml`, and `release-command.yml` (C-04); propagated immutable `commit_sha` and `tree_sha` from `release` to `publish` job in `release-command.yml` (C-06); updated Control Center UI lifecycle display in `runtime/control-center/control-center-app.mjs` to the canonical 10-stage lifecycle including `RELEASE` (C-10). Verified in ordered CI `46598481979` (PASS) and EA-04 smoke `46598482034` (PASS) on `738be6a`.
- Completed software-level operational closure for C-01 (automatic `assuranceRequired` derivation in `evaluateRun`, `decideAcceptance`, and Autopilot when `executionTrustPolicy` / `assuranceVersion === 1` / `requireAuthenticatedExecution` is active), C-02 (trusted `policyGuardBaseRef` / `DKF_POLICY_GUARD_BASE_REF` forcing authoritative Git Policy Guard against `HEAD`), C-05 (`digestCiMatrixInput` + `ciMatrixInputSha256` binding with `--require-ci-binding`), C-07 (`requireClean` / `--require-clean` / `DKF_REQUIRE_CLEAN_GIT=1`), C-08/C-09 (strict E2E publication simulation & installed lifecycle), and C-10 (session-token-gated `GET /api/assurance` requiring clean authoritative local Git `HEAD`/tree). Verified in ordered CI `46600623970` (`1eb6d7b`) and `46601243239` (`78b796f`) — PASS. All 4 Codex adversarial suites byte-identical; 25/25 tests pass in `assurance:ea12:test`. Only host-level OS Administrator action for C-03 (`C:\ProgramData\dkf-authority\` NTFS ACLs) remains outside software scope. RELEASE REMAINS BLOCKED.
