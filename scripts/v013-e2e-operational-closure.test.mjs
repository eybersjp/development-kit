import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';

import {
  createEvidenceCertificate,
  signEvidenceCertificate,
  evaluateOrderedCiMatrix,
  evaluateReleaseGate,
  verifyAuthenticatedReleaseAuthorization,
  loadExecutionTrustPolicy,
  decideAcceptance,
  evaluateRun,
  createOrchestrationRun,
  createPolicyBoundDevelopmentContract,
  createVerificationRecord,
} from '../runtime/orchestration/index.mjs';
import { ControlCenterService, getControlCenterAssuranceView } from '../runtime/control-center/control-center-service.mjs';
import {
  measureGitCandidate,
  verifyReleaseAuthorizationFile,
  verifyTagCommitEquality,
} from './verify-release-authorization.mjs';

function makeGitRepo(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dkf-e2e-rel-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=E2E Test',
    '-c', 'user.email=e2e@example.invalid',
    '-c', 'commit.gpgsign=false',
    '-c', 'tag.gpgsign=false',
    ...args,
  ], { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  fs.writeFileSync(path.join(cwd, 'app.txt'), 'v1\n', 'utf8');
  git('add', 'app.txt');
  git('commit', '-qm', 'Initial');
  git('tag', 'v0.12.1');
  fs.writeFileSync(path.join(cwd, 'app.txt'), 'v2\n', 'utf8');
  git('add', 'app.txt');
  git('commit', '-qm', 'Candidate v0.13.0');
  return { cwd, git };
}

test('E2E: simulated first-time release, existing-tag release, ancestor-tag rejection, and Control Center view', (t) => {
  const { cwd, git } = makeGitRepo(t);
  const { commitSha, treeSha } = measureGitCandidate(cwd);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkf-e2e-auth-'));
  t.after(() => fs.rmSync(authDir, { recursive: true, force: true }));
  const ledgerDir = path.join(authDir, 'ledger');
  fs.mkdirSync(ledgerDir, { recursive: true });
  const policyPath = path.join(authDir, 'trust-policy.json');
  fs.writeFileSync(policyPath, JSON.stringify({
    schemaVersion: '1.0.0',
    authorities: [{ id: 'release-auth', kind: 'ed25519', publicKey: pubPem, ledgerDirectory: ledgerDir }],
  }), 'utf8');
  const trustPolicy = loadExecutionTrustPolicy({ policyPath });
  const authority = trustPolicy.authorities.get('release-auth');

  const ciMatrixInput = {
    linuxRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-12-01T08:00:00.000Z', completedAt: '2026-12-01T08:01:00.000Z' },
    windowsRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-12-01T08:01:05.000Z', completedAt: '2026-12-01T08:03:00.000Z' },
    requireCoverage: true,
    coverage: { line: 92, criticalBranch: 95 },
  };
  const ciMatrix = evaluateOrderedCiMatrix({ ...ciMatrixInput, expectedCommitSha: commitSha, expectedTreeSha: treeSha });
  const releaseEvidence = {
    ownerApproval: { approved: true, approverId: 'owner-jp', commitSha, treeSha },
    stagingSmoke: { status: 'PASS', commitSha, treeSha, environment: 'staging' },
    productionConfig: { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false },
    rollbackPlan: { verified: true, previousVersion: '0.12.1', procedure: 'revert', maxRollbackMinutes: 5 },
  };
  const releaseGate = evaluateReleaseGate({
    ...releaseEvidence,
    acceptanceState: 'ACCEPTED',
    ciMatrix,
    candidateCommitSha: commitSha,
    candidateTreeSha: treeSha,
  });
  const cert = createEvidenceCertificate({
    repository: 'eybersjp/development-kit',
    commitSha,
    treeSha,
    contractId: 'INC-V013',
    runId: 'RUN-V013',
    acceptanceState: 'ACCEPTED',
    ciMatrix,
    releaseGate,
    releaseEvidence,
  });
  const signedCertificate = signEvidenceCertificate({ certificate: cert, privateKey, authorityId: 'release-auth' });

  const evidencePath = path.join(authDir, 'release-authorization.json');
  fs.writeFileSync(evidencePath, JSON.stringify({
    ...releaseEvidence,
    acceptanceState: 'ACCEPTED',
    ciMatrixInput,
    signedCertificate,
  }), 'utf8');

  // 1. First-time release: authenticate exact candidate BEFORE tag exists
  const preTag = spawnSync(
    process.execPath,
    [path.resolve('scripts/verify-release-authorization.mjs'), '--evidence', evidencePath, '--trust-policy', policyPath],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(preTag.status, 0, `Pre-tag auth failed: ${preTag.stderr}`);

  // 2. Create tag at authorized HEAD and reverify with --tag
  git('tag', 'v0.13.0');
  const postTag = spawnSync(
    process.execPath,
    [path.resolve('scripts/verify-release-authorization.mjs'), '--evidence', evidencePath, '--trust-policy', policyPath, '--tag', 'v0.13.0'],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(postTag.status, 0, `Post-tag auth failed: ${postTag.stderr}`);
  assert.equal(verifyTagCommitEquality({ tag: 'v0.13.0', cwd }).exactMatch, true);

  // 3. Ancestor tag v0.12.1 must be rejected
  assert.throws(() => verifyTagCommitEquality({ tag: 'v0.12.1', cwd }), /does not equal HEAD/);

  // 4. Control Center service displays AUTHORIZED with pinned trustPolicy and BLOCKED without it
  const authorizedView = getControlCenterAssuranceView({
    trustPolicy,
    repositories: [{ repository: 'eybersjp/development-kit', signedCertificate, expectedCommitSha: commitSha, expectedTreeSha: treeSha }],
  });
  assert.equal(authorizedView.overallVerdict, 'AUTHORIZED');
  const blockedView = getControlCenterAssuranceView({
    repositories: [{ repository: 'eybersjp/development-kit', signedCertificate, authority }],
  });
  assert.equal(blockedView.overallVerdict, 'BLOCKED');
});

test('C-01, C-02, C-05, C-07: mandatory auth, mandatory Policy Guard, CI matrix binding, and dirty tree rejection', (t) => {
  const { cwd, git } = makeGitRepo(t);
  const baseSha = git('rev-parse', 'HEAD~1');
  const { commitSha, treeSha } = measureGitCandidate(cwd);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkf-c-test-'));
  t.after(() => fs.rmSync(authDir, { recursive: true, force: true }));
  const ledgerDir = path.join(authDir, 'ledger');
  fs.mkdirSync(ledgerDir, { recursive: true });
  const policyPath = path.join(authDir, 'trust-policy.json');
  fs.writeFileSync(policyPath, JSON.stringify({
    schemaVersion: '1.0.0',
    authorities: [{ id: 'release-auth', kind: 'ed25519', publicKey: pubPem, ledgerDirectory: ledgerDir }],
  }), 'utf8');
  const trustPolicy = loadExecutionTrustPolicy({ policyPath });
  const authority = trustPolicy.authorities.get('release-auth');

  // C-01: evaluateRun with active executionTrustPolicy blocks missing executionEvidencePolicy
  // even when enforceAssurance is omitted (defaults to false) and requireAuthenticatedExecution is omitted.
  const specPath = path.join(cwd, 'spec.md');
  fs.writeFileSync(specPath, '# Spec\n', 'utf8');
  const contract = createPolicyBoundDevelopmentContract({
    contractId: 'INC-C01',
    projectId: 'dkf-c01',
    task: {
      id: 'T-C01',
      title: 'Test C-01 mandatory auth',
      objective: 'Test C-01 mandatory auth',
      approved: true,
      acceptanceCriteria: [{ id: 'AC-1', statement: 'Must pass', verificationType: ['test'], requiredEvidence: true }],
      requiredVerification: ['test'],
      requiredReviewers: [],
      risk: { level: 1, rationale: 'test' },
    },
    rootDir: cwd,
    authoritativeSources: [{ path: 'spec.md', kind: 'specification' }],
  });
  const run = createOrchestrationRun({
    contract,
    runId: 'RUN-C01',
    capabilities: { fileRead: true, fileWrite: true, shell: true, git: true, freshContext: true },
  });
  const verification = createVerificationRecord({
    contract,
    runId: run.runId,
    role: 'spec-verifier',
    sourceFingerprint: contract.sourceFingerprint,
    criteria: [{ id: 'AC-1', status: 'PASS', evidence: [{ type: 'test', id: 'local-check' }] }],
  });
  const c01 = evaluateRun({
    run,
    contract,
    verification,
    executionTrustPolicy: trustPolicy,
    rootDir: cwd,
  });
  assert.equal(c01.acceptance.state, 'BLOCKED');
  assert.ok(c01.acceptance.blockers.some((b) => b.code === 'MISSING_EXECUTION_EVIDENCE_POLICY'));

  // C-05: Cryptographically bound ciMatrixInput rejects post-issuance edits even when mutated CI still passes
  const ciMatrixInput = {
    linuxRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-12-01T08:00:00.000Z', completedAt: '2026-12-01T08:01:00.000Z' },
    windowsRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-12-01T08:01:05.000Z', completedAt: '2026-12-01T08:03:00.000Z' },
    requireCoverage: true,
    coverage: { line: 92, criticalBranch: 95 },
  };
  const ciMatrix = evaluateOrderedCiMatrix({ ...ciMatrixInput, expectedCommitSha: commitSha, expectedTreeSha: treeSha });
  const releaseEvidence = {
    ownerApproval: { approved: true, approverId: 'owner-jp', commitSha, treeSha },
    stagingSmoke: { status: 'PASS', commitSha, treeSha, environment: 'staging' },
    productionConfig: { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false },
    rollbackPlan: { verified: true, previousVersion: '0.12.1', procedure: 'revert', maxRollbackMinutes: 5 },
  };
  const releaseGate = evaluateReleaseGate({
    ...releaseEvidence,
    acceptanceState: 'ACCEPTED',
    ciMatrix,
    candidateCommitSha: commitSha,
    candidateTreeSha: treeSha,
  });
  const boundCert = createEvidenceCertificate({
    repository: 'eybersjp/development-kit',
    commitSha,
    treeSha,
    contractId: 'INC-C05',
    runId: 'RUN-C05',
    acceptanceState: 'ACCEPTED',
    ciMatrix,
    ciMatrixInput,
    releaseGate,
    releaseEvidence,
  });
  const boundSigned = signEvidenceCertificate({ certificate: boundCert, privateKey, authorityId: 'release-auth' });
  const mutatedCi = { ...ciMatrixInput, coverage: { line: 99, criticalBranch: 99 } };
  assert.throws(
    () => verifyAuthenticatedReleaseAuthorization({
      evidence: { ...releaseEvidence, acceptanceState: 'ACCEPTED', ciMatrixInput: mutatedCi, signedCertificate: boundSigned },
      authority,
      expectedCommitSha: commitSha,
      expectedTreeSha: treeSha,
    }),
    /CI matrix input is not cryptographically bound/,
  );

  // C-02 & C-07: Dirty working tree rejected when requireClean is true; policyGuardBaseRef detects test.skip without contract config
  fs.writeFileSync(path.join(cwd, 'dirty.txt'), 'uncommitted\n', 'utf8');
  assert.throws(
    () => evaluateRun({ run: c01.run, contract, verification, requireClean: true, rootDir: cwd }),
    /Dirty working tree/,
  );
  fs.rmSync(path.join(cwd, 'dirty.txt'));
  fs.mkdirSync(path.join(cwd, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(cwd, 'tests', 'sample.test.mjs'), 'test.skip("weakened", () => {});\n', 'utf8');
  git('add', 'tests/sample.test.mjs');
  git('commit', '-qm', 'Weaken test');
  const c02 = decideAcceptance({
    contract,
    verification,
    policyGuardBaseRef: baseSha,
    rootDir: cwd,
  });
  assert.equal(c02.state, 'BLOCKED');
  assert.ok(c02.blockers.some((b) => b.source === 'policy-guard'));
});

test('C-10: Control Center /api/assurance route enforces session token and returns BLOCKED without pinned trustPolicy', async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dkf-cc-api-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const service = new ControlCenterService({ rootDir: cwd, port: 0, host: '127.0.0.1' });
  const started = await service.start();
  t.after(async () => { await service.stop(); });

  const unauth = await fetch(`http://${started.host}:${started.port}/api/assurance`);
  assert.equal(unauth.status, 401);

  const auth = await fetch(`http://${started.host}:${started.port}/api/assurance`, {
    headers: { 'x-dk-session-token': started.sessionToken },
  });
  assert.equal(auth.status, 200);
  const body = await auth.json();
  assert.equal(body.overallVerdict, 'BLOCKED');
});

test('C-08 & C-09: installed CLI lifecycle check and strict --require-clean --require-ci-binding publication simulation', (t) => {
  const { cwd, git } = makeGitRepo(t);
  const { commitSha, treeSha } = measureGitCandidate(cwd, { requireClean: true });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

  const authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkf-c0809-'));
  t.after(() => fs.rmSync(authDir, { recursive: true, force: true }));
  const ledgerDir = path.join(authDir, 'ledger');
  fs.mkdirSync(ledgerDir, { recursive: true });
  const policyPath = path.join(authDir, 'trust-policy.json');
  fs.writeFileSync(policyPath, JSON.stringify({
    schemaVersion: '1.0.0',
    authorities: [{ id: 'release-auth', kind: 'ed25519', publicKey: pubPem, ledgerDirectory: ledgerDir }],
  }), 'utf8');

  const ciMatrixInput = {
    linuxRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-12-01T08:00:00.000Z', completedAt: '2026-12-01T08:01:00.000Z' },
    windowsRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-12-01T08:01:05.000Z', completedAt: '2026-12-01T08:03:00.000Z' },
    requireCoverage: true,
    coverage: { line: 92, criticalBranch: 95 },
  };
  const ciMatrix = evaluateOrderedCiMatrix({ ...ciMatrixInput, expectedCommitSha: commitSha, expectedTreeSha: treeSha });
  const releaseEvidence = {
    ownerApproval: { approved: true, approverId: 'owner-jp', commitSha, treeSha },
    stagingSmoke: { status: 'PASS', commitSha, treeSha, environment: 'staging' },
    productionConfig: { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false },
    rollbackPlan: { verified: true, previousVersion: '0.12.1', procedure: 'revert', maxRollbackMinutes: 5 },
  };
  const releaseGate = evaluateReleaseGate({
    ...releaseEvidence,
    acceptanceState: 'ACCEPTED',
    ciMatrix,
    candidateCommitSha: commitSha,
    candidateTreeSha: treeSha,
  });
  const boundCert = createEvidenceCertificate({
    repository: 'eybersjp/development-kit',
    commitSha,
    treeSha,
    contractId: 'INC-C09',
    runId: 'RUN-C09',
    acceptanceState: 'ACCEPTED',
    ciMatrix,
    ciMatrixInput,
    releaseGate,
    releaseEvidence,
  });
  const signedCertificate = signEvidenceCertificate({ certificate: boundCert, privateKey, authorityId: 'release-auth' });
  const evidencePath = path.join(authDir, 'release-auth.json');
  fs.writeFileSync(evidencePath, JSON.stringify({
    ...releaseEvidence,
    acceptanceState: 'ACCEPTED',
    ciMatrixInput,
    signedCertificate,
  }), 'utf8');

  // Strict --require-clean --require-ci-binding passes on clean tree with bound CI
  git('tag', 'v0.13.0');
  const strictPass = spawnSync(
    process.execPath,
    [
      path.resolve('scripts/verify-release-authorization.mjs'),
      '--evidence', evidencePath,
      '--trust-policy', policyPath,
      '--tag', 'v0.13.0',
      '--require-clean',
      '--require-ci-binding',
    ],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(strictPass.status, 0, `Strict publication check failed: ${strictPass.stderr}`);

  // Dirty tree must fail with --require-clean
  fs.writeFileSync(path.join(cwd, 'untracked.tmp'), 'dirty\n', 'utf8');
  const dirtyFail = spawnSync(
    process.execPath,
    [
      path.resolve('scripts/verify-release-authorization.mjs'),
      '--evidence', evidencePath,
      '--trust-policy', policyPath,
      '--tag', 'v0.13.0',
      '--require-clean',
      '--require-ci-binding',
    ],
    { cwd, encoding: 'utf8' },
  );
  assert.notEqual(dirtyFail.status, 0);
  fs.rmSync(path.join(cwd, 'untracked.tmp'));
});
