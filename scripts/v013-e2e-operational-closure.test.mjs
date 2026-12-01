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
  loadExecutionTrustPolicy,
} from '../runtime/orchestration/index.mjs';
import { getControlCenterAssuranceView } from '../runtime/control-center/control-center-service.mjs';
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
