import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEvidenceCertificate,
  verifyEvidenceCertificate,
  renderEvidenceCertificateMarkdown,
} from '../runtime/orchestration/index.mjs';

const commitSha = 'a'.repeat(40);
const treeSha = 'b'.repeat(40);

test('EA-09 creates reproducible, commit-bound machine and human-readable evidence certificates', () => {
  const input = {
    repository: 'eybersjp/development-kit',
    commitSha,
    treeSha,
    contractId: 'INC-EA-09',
    runId: 'RUN-09',
    acceptanceState: 'ACCEPTED',
    ciMatrix: { passed: true, blockers: [] },
    releaseGate: { verdict: 'AUTHORIZED', blockers: [] },
    receipts: [{ authorityId: 'ci-1', executionId: 'ex-1', criterionId: 'AC-1', receiptSha256: 'sha256:' + 'f'.repeat(64) }],
  };
  const c1 = createEvidenceCertificate(input);
  const c2 = createEvidenceCertificate(input);
  assert.equal(c1.certificateSha256, c2.certificateSha256);

  const verified = verifyEvidenceCertificate(c1, { expectedCommitSha: commitSha, expectedTreeSha: treeSha });
  assert.equal(verified.valid, true);

  const md = renderEvidenceCertificateMarkdown(c1);
  assert.match(md, /DKF Engineering Assurance Evidence Certificate/);
  assert.match(md, new RegExp(commitSha));
  assert.match(md, /AUTHORIZED/);
});

test('EA-09 rejects tampered certificates and commit/tree mismatches', () => {
  const c1 = createEvidenceCertificate({
    repository: 'eybersjp/development-kit',
    commitSha,
    treeSha,
    contractId: 'INC-EA-09',
    runId: 'RUN-09',
    acceptanceState: 'ACCEPTED',
    ciMatrix: { passed: true, blockers: [] },
    releaseGate: { verdict: 'BLOCKED', blockers: [{ code: 'MISSING_OWNER_RELEASE_APPROVAL' }] },
  });
  const tampered = { ...c1, releaseVerdict: 'AUTHORIZED' };
  assert.throws(() => verifyEvidenceCertificate(tampered), /digest mismatch/);
  assert.throws(() => verifyEvidenceCertificate(c1, { expectedCommitSha: 'c'.repeat(40) }), /commitSha mismatch/);
});
