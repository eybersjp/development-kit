import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import {
  createEvidenceCertificate,
  verifyEvidenceCertificate,
  signEvidenceCertificate,
  verifyAuthenticatedEvidenceCertificate,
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

test('RB-05 authenticated Ed25519 evidence certificate rejects recalculated digest on modified certificate and substituted authority', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const rogue = generateKeyPairSync('ed25519');
  const authority = { id: 'cert-auth-1', publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
  const cert = createEvidenceCertificate({
    repository: 'eybersjp/development-kit',
    commitSha,
    treeSha,
    contractId: 'INC-RB05',
    runId: 'RUN-RB05',
    acceptanceState: 'ACCEPTED',
    ciMatrix: { passed: true, blockers: [] },
    releaseGate: { verdict: 'AUTHORIZED', blockers: [] },
  });
  const signed = signEvidenceCertificate({ certificate: cert, privateKey, authorityId: 'cert-auth-1' });
  const verified = verifyAuthenticatedEvidenceCertificate({
    signedCertificate: signed,
    authority,
    expectedCommitSha: commitSha,
    expectedTreeSha: treeSha,
  });
  assert.equal(verified.authenticated, true);

  // Recalculating local digest on a modified certificate MUST still fail cryptographic verification
  const rewrittenCert = createEvidenceCertificate({
    repository: 'eybersjp/development-kit',
    commitSha,
    treeSha,
    contractId: 'INC-RB05',
    runId: 'RUN-RB05',
    acceptanceState: 'BLOCKED',
    ciMatrix: { passed: false, blockers: [] },
    releaseGate: { verdict: 'BLOCKED', blockers: [] },
  });
  assert.throws(
    () => verifyAuthenticatedEvidenceCertificate({
      signedCertificate: { ...signed, certificate: rewrittenCert },
      authority,
      expectedCommitSha: commitSha,
      expectedTreeSha: treeSha,
    }),
    /signature verification failed/,
  );

  // Substituted authority key rejected
  assert.throws(
    () => verifyAuthenticatedEvidenceCertificate({
      signedCertificate: signed,
      authority: { id: 'cert-auth-1', publicKey: rogue.publicKey.export({ type: 'spki', format: 'pem' }).toString() },
    }),
    /signature verification failed/,
  );
});
