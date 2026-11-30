import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Save under scripts/ and run with node --test scripts/<filename>.mjs.
import { verifyReleaseAuthorizationFile } from './verify-release-authorization.mjs';
import { measureAuthoritativeGitState } from '../runtime/orchestration/assurance-context.mjs';
import { evaluateOrderedCiMatrix } from '../runtime/orchestration/ci-verification-matrix.mjs';
import { createEvidenceCertificate, signEvidenceCertificate } from '../runtime/orchestration/evidence-certificate.mjs';
import { loadExecutionTrustPolicy } from '../runtime/orchestration/execution-authority.mjs';
import { createVerificationRecord, evaluateRun, prepareTaskRun } from '../runtime/orchestration/index.mjs';
import { evaluateReleaseGate } from '../runtime/orchestration/release-gate.mjs';
import { enforceAutopilotOrchestrationGate } from '../runtime/autopilot/orchestration-result-gate.mjs';
import { buildCrossRepositoryAssuranceView } from '../runtime/control-center/assurance-view.mjs';

const repository = 'example/release-fixture';
const authorityId = 'fixture-release-authority';
const candidate = { commitSha: 'a'.repeat(40), treeSha: 'b'.repeat(40) };
const expectedGit = { expectedCommitSha: candidate.commitSha, expectedTreeSha: candidate.treeSha };

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'dkf-adv-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value), 'utf8');
}

function keyPair() {
  return generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function releaseInputs() {
  const run = { ...candidate, status: 'completed', conclusion: 'success' };
  return {
    acceptanceState: 'ACCEPTED',
    ciMatrixInput: {
      linuxRun: { ...run, completedAt: '2026-01-01T00:00:00Z' },
      windowsRun: { ...run, startedAt: '2026-01-01T00:01:00Z' },
    },
    stagingSmoke: { ...candidate, status: 'PASS', environment: 'staging-a' },
    productionConfig: { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false },
    rollbackPlan: { verified: true, previousVersion: 'v1', procedure: 'Restore v1', maxRollbackMinutes: 10 },
    ownerApproval: { ...candidate, approved: true, approverId: 'release-owner' },
  };
}

function evaluateInputs(inputs) {
  return evaluateReleaseGate({
    ...inputs,
    candidateCommitSha: candidate.commitSha,
    candidateTreeSha: candidate.treeSha,
    ciMatrix: evaluateOrderedCiMatrix({ ...inputs.ciMatrixInput, ...expectedGit }),
  });
}

function signedFixture(t) {
  const root = workspace(t);
  const keys = keyPair();
  const policyPath = join(root, 'trust-policy.json');
  const evidencePath = join(root, 'evidence.json');
  writeJson(policyPath, {
    schemaVersion: '1.0.0',
    authorities: [{ id: authorityId, publicKey: keys.publicKey, ledgerDirectory: root }],
  });
  const trustPolicy = loadExecutionTrustPolicy({ policyPath });
  const inputs = releaseInputs();
  const certificate = createEvidenceCertificate({
    repository, ...candidate, contractId: 'fixture-contract', runId: 'fixture-run',
    acceptanceState: inputs.acceptanceState, ciMatrix: { passed: true },
    releaseGate: evaluateInputs(inputs),
  });
  const sign = (privateKey, id = authorityId) =>
    signEvidenceCertificate({ certificate, privateKey, authorityId: id });
  const verify = evidence => {
    writeJson(evidencePath, evidence);
    const authority = trustPolicy.authorities.get(evidence.signedCertificate.authorityId);
    return verifyReleaseAuthorizationFile({ evidencePath, authority, ...expectedGit });
  };
  const evidence = { ...inputs, signedCertificate: sign(keys.privateKey) };
  assert.equal(verify(evidence).verdict, 'AUTHORIZED');
  return { evidence, sign, trustPolicy, verify };
}

test('ADV-01 rejects a self-generated key with an untrusted authority ID', t => {
  const { evidence, sign, verify } = signedFixture(t);
  const keys = keyPair();
  const id = 'untrusted-authority';
  assert.throws(() => verify({
    ...evidence,
    signedCertificate: sign(keys.privateKey, id),
    authority: { id, publicKey: keys.publicKey },
  }), /pinned authority|untrusted authority/i);
});

test('ADV-02 rejects a replacement key accompanying a forged certificate', t => {
  const { evidence, sign, trustPolicy, verify } = signedFixture(t);
  const keys = keyPair();
  const signedCertificate = sign(keys.privateKey);
  const authority = trustPolicy.authorities.get(authorityId);
  assert.throws(() => verify({
    ...evidence, signedCertificate, authority: { id: authorityId, publicKey: keys.publicKey },
  }), /signature verification failed/i);
  const view = buildCrossRepositoryAssuranceView({
    repositories: [{ repository, signedCertificate, authority, ...expectedGit }],
  });
  assert.equal(view.overallVerdict, 'BLOCKED');
  assert.equal(view.repositories[0].verified, false);
  assert.equal(view.repositories[0].blockers[0].code, 'INVALID_EVIDENCE_CERTIFICATE');
});

test('ADV-03 rejects owner approval changes after certificate issuance', t => {
  const { evidence, verify } = signedFixture(t);
  const changed = structuredClone(evidence);
  changed.ownerApproval.approverId = 'different-owner';
  assert.equal(evaluateInputs(changed).verdict, 'AUTHORIZED');
  assert.throws(() => verify(changed));
});

for (const [field, patch] of [
  ['stagingSmoke', { environment: 'staging-b' }],
  ['productionConfig', { target: 'production-b' }],
  ['rollbackPlan', { previousVersion: 'v0', procedure: 'Restore v0' }],
]) {
  test(`ADV-04 rejects changes to ${field} after certificate issuance`, t => {
    const { evidence, verify } = signedFixture(t);
    const changed = structuredClone(evidence);
    Object.assign(changed[field], patch);
    assert.equal(evaluateInputs(changed).verdict, 'AUTHORIZED');
    assert.throws(() => verify(changed));
  });
}

test('ADV-07 rejects a dirty working tree when requireClean is true', t => {
  const root = workspace(t);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const tracked = join(root, 'tracked.txt');
  git('init', '-q');
  writeFileSync(tracked, 'clean\n');
  git('add', 'tracked.txt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=.git/no-hooks', 'commit', '-qm', 'Fixture');
  assert.equal(git('status', '--porcelain'), '');
  const clean = measureAuthoritativeGitState(root, { requireClean: true });
  assert.deepEqual(clean, { commitSha: git('rev-parse', 'HEAD'), treeSha: git('rev-parse', 'HEAD^{tree}') });
  writeFileSync(tracked, 'dirty\n');
  assert.match(git('status', '--porcelain'), /M tracked\.txt/);
  assert.deepEqual(measureAuthoritativeGitState(root, { requireClean: false }), clean);
  let dirty;
  try {
    dirty = measureAuthoritativeGitState(root, { requireClean: true });
  } catch (error) {
    assert.match(error.message, /dirty|unclean|working tree|uncommitted/i);
    return;
  }
  assert.equal(dirty, null, 'a dirty checkout must not yield authoritative Git state');
});

test('ADV-08 rejects unsigned release authorization at RELEASE', t => {
  const rootDir = workspace(t);
  writeFileSync(join(rootDir, 'spec.md'), '# Spec\nRequired behavior.\n');
  const { contract, run } = prepareTaskRun({
    rootDir, projectId: 'fixture-project', runId: 'release-run',
    task: { id: 'RELEASE-TASK', status: 'approved', objective: 'Verify release behavior', risk: { level: 0 },
      acceptanceCriteria: [{ id: 'AC-1', statement: 'Required behavior passes', verificationType: ['test'] }],
      requiredVerification: ['tests'] },
    authoritativeSources: [{ path: 'spec.md', kind: 'specification', authority: 'required' }],
    capabilities: { fileRead: true, fileWrite: true, shell: true, git: true, freshContext: true },
  });
  const { sourceFingerprint } = contract;
  const verification = createVerificationRecord({
    contract, runId: run.runId, role: 'spec-verifier', sourceFingerprint,
    criteria: [{ id: 'AC-1', status: 'PASS', evidence: [{ type: 'test', id: 'fixture-tests' }] }],
  });
  assert.equal(evaluateRun({ rootDir, contract, run, verification }).acceptance.state, 'ACCEPTED');
  const state = { currentStage: 'RELEASE', assuranceVersion: 1 };
  const result = { status: 'completed', orchestration: {
    activeContractId: contract.contractId, activeRunId: run.runId, sourceFingerprint,
  } };
  const inputs = releaseInputs();
  assert.equal(evaluateInputs(inputs).verdict, 'AUTHORIZED');
  const releaseAuthorization = { ...inputs, ciMatrix: evaluateOrderedCiMatrix({ ...inputs.ciMatrixInput, ...expectedGit }) };
  assert.throws(() => enforceAutopilotOrchestrationGate(state, result, rootDir, {
    expectedGitState: candidate, releaseAuthorization,
  }), /signature|signed|authenticat/i);
});
