import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { evaluateOrderedCiMatrix } from '../runtime/orchestration/ci-verification-matrix.mjs';
import {
  createEvidenceCertificate,
  signEvidenceCertificate,
} from '../runtime/orchestration/evidence-certificate.mjs';
import { evaluateReleaseGate } from '../runtime/orchestration/release-gate.mjs';
import * as release from './verify-release-authorization.mjs';

// ADV-02/ADV-16 and ADV-11 signature-binding bypass reproductions are omitted.
// The inspected commit lacks verifyTagCommitEquality. The tag tests report
// the missing export as a test failure so the file can still run.
function tagVerifier() {
  assert.equal(typeof release.verifyTagCommitEquality, 'function',
    'verify-release-authorization.mjs must export verifyTagCommitEquality');
  return release.verifyTagCommitEquality;
}

function gitFixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'dkf-release-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'release-test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  git('commit', '--quiet', '--allow-empty', '-m', 'Ancestor');
  git('tag', 'ancestor');
  writeFileSync(join(cwd, 'candidate.txt'), 'release candidate\n');
  git('add', 'candidate.txt');
  git('commit', '--quiet', '-m', 'Candidate');
  git('tag', 'candidate');
  return { cwd, git };
}

function signedRelease(t) {
  const { cwd } = gitFixture(t);
  const { commitSha, treeSha } = release.measureGitCandidate(cwd);
  const candidate = { commitSha, treeSha };
  const run = { ...candidate, status: 'completed', conclusion: 'success' };
  const ciMatrixInput = {
    linuxRun: { ...run, completedAt: '2026-01-01T12:00:00.000Z' },
    windowsRun: { ...run, startedAt: '2026-01-01T13:00:00.000Z' },
    requireCoverage: true,
    coverage: { line: 95, criticalBranch: 97 },
  };
  const ciMatrix = evaluateOrderedCiMatrix({
    ...ciMatrixInput,
    expectedCommitSha: commitSha,
    expectedTreeSha: treeSha,
  });
  assert.equal(ciMatrix.passed, true);
  const acceptanceState = 'ACCEPTED';
  const releaseEvidence = {
    ownerApproval: { ...candidate, approved: true, approverId: 'test-owner' },
    stagingSmoke: { ...candidate, status: 'PASS', environment: 'staging' },
    productionConfig: { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false },
    rollbackPlan: {
      verified: true,
      previousVersion: 'v1.0.0',
      procedure: 'Redeploy the previous version',
      maxRollbackMinutes: 10,
    },
  };
  const releaseGate = evaluateReleaseGate({
    ...releaseEvidence, acceptanceState, ciMatrix,
    candidateCommitSha: commitSha, candidateTreeSha: treeSha,
  });
  assert.equal(releaseGate.verdict, 'AUTHORIZED');
  const certificate = createEvidenceCertificate({
    ...candidate, repository: 'example/project', contractId: 'test-contract',
    runId: 'test-run', acceptanceState, ciMatrix, releaseGate, releaseEvidence,
  });
  const keys = generateKeyPairSync('ed25519');
  const authority = {
    id: 'test-release-authority',
    publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }),
  };
  const signedCertificate = signEvidenceCertificate({
    certificate, privateKey: keys.privateKey, authorityId: authority.id,
  });
  const bundle = { ...releaseEvidence, acceptanceState, ciMatrixInput, signedCertificate };
  const evidencePath = join(cwd, 'authorization.json');
  function verify(input = bundle) {
    writeFileSync(evidencePath, JSON.stringify(input));
    return release.verifyReleaseAuthorizationFile({ cwd, evidencePath, authority });
  }
  return { cwd, bundle, verify };
}

test('ADV-10 rejects an existing ancestor tag and accepts an exact HEAD tag', (t) => {
  const { cwd, git } = gitFixture(t);
  const verify = tagVerifier();
  assert.equal(git('rev-parse', 'refs/tags/ancestor'), git('rev-parse', 'HEAD^'));
  assert.notEqual(git('rev-parse', 'refs/tags/ancestor'), git('rev-parse', 'HEAD'));
  assert.throws(() => verify({ tag: 'ancestor', cwd }));
  assert.equal(git('rev-parse', 'refs/tags/candidate'), git('rev-parse', 'HEAD'));
  assert.doesNotThrow(() => verify({ tag: 'candidate', cwd }));
});

test('release authorization rejects CI evidence that fails ordering or coverage', (t) => {
  const { bundle, verify } = signedRelease(t);
  assert.equal(verify().verdict, 'AUTHORIZED');
  const wrongOrder = structuredClone(bundle);
  wrongOrder.ciMatrixInput.windowsRun.startedAt = '2026-01-01T11:00:00.000Z';
  assert.throws(() => verify(wrongOrder), /CI_MATRIX_FAILED/);
  const lowCoverage = structuredClone(bundle);
  lowCoverage.ciMatrixInput.coverage.line = 79;
  assert.throws(() => verify(lowCoverage), /CI_MATRIX_FAILED/);
});

test('ADV-15 accepts a signed release bundle with matching CI evidence and HEAD tag', (t) => {
  const { cwd, verify } = signedRelease(t);
  const gate = verify();
  assert.equal(gate.verdict, 'AUTHORIZED');
  assert.deepEqual(gate.blockers, []);
  assert.doesNotThrow(() => tagVerifier()({ tag: 'candidate', cwd }));
});
