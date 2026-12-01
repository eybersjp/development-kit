import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { createEvidenceCertificate, signEvidenceCertificate } from '../runtime/orchestration/index.mjs';
import { buildCrossRepositoryAssuranceView } from '../runtime/control-center/assurance-view.mjs';

const commitSha = 'a'.repeat(40);
const treeSha = 'b'.repeat(40);

test('EA-10 Control Center requires Ed25519 authenticated certificates and fails closed on unsigned, tampered, or missing certs', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const authority = { id: 'cc-auth-1', publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
  const trustPolicy = { schemaVersion: '1.0.0', authorities: new Map([[authority.id, authority]]) };

  const validCert = createEvidenceCertificate({
    repository: 'eybersjp/development-kit',
    commitSha,
    treeSha,
    contractId: 'INC-1',
    runId: 'RUN-1',
    acceptanceState: 'ACCEPTED',
    ciMatrix: { passed: true, blockers: [] },
    releaseGate: { verdict: 'AUTHORIZED', blockers: [] },
  });
  const signedCert = signEvidenceCertificate({ certificate: validCert, privateKey, authorityId: 'cc-auth-1' });

  // Missing trustPolicy must fail closed even when repo.authority is supplied
  const noTrustPolicy = buildCrossRepositoryAssuranceView({
    repositories: [{ repository: 'eybersjp/development-kit', signedCertificate: signedCert, authority, expectedCommitSha: commitSha, expectedTreeSha: treeSha }],
  });
  assert.equal(noTrustPolicy.overallVerdict, 'BLOCKED');
  assert.ok(noTrustPolicy.repositories[0].blockers.some((b) => b.code === 'INVALID_EVIDENCE_CERTIFICATE'));

  const allPass = buildCrossRepositoryAssuranceView({
    trustPolicy,
    repositories: [{ repository: 'eybersjp/development-kit', signedCertificate: signedCert, expectedCommitSha: commitSha, expectedTreeSha: treeSha }],
  });
  assert.equal(allPass.overallVerdict, 'AUTHORIZED');
  assert.equal(allPass.totalBlockers, 0);

  // Unsigned certificate (digest-only) must be blocked
  const unsigned = buildCrossRepositoryAssuranceView({
    trustPolicy,
    repositories: [{ repository: 'eybersjp/development-kit', certificate: validCert, expectedCommitSha: commitSha, expectedTreeSha: treeSha }],
  });
  assert.equal(unsigned.overallVerdict, 'BLOCKED');
  assert.ok(unsigned.repositories[0].blockers.some((b) => b.code === 'MISSING_AUTHENTICATED_EVIDENCE_CERTIFICATE'));

  // Tampered signed certificate must be blocked
  const tampered = { ...signedCert, certificate: { ...validCert, releaseVerdict: 'BLOCKED' } };
  const mixed = buildCrossRepositoryAssuranceView({
    trustPolicy,
    repositories: [
      { repository: 'eybersjp/development-kit', signedCertificate: signedCert, expectedCommitSha: commitSha, expectedTreeSha: treeSha },
      { repository: 'eybersjp/other-repo', signedCertificate: tampered },
      { repository: 'eybersjp/missing-repo', signedCertificate: null },
    ],
  });
  assert.equal(mixed.overallVerdict, 'BLOCKED');
  assert.equal(mixed.authorizedRepositories, 1);
  assert.equal(mixed.blockedRepositories, 2);
  assert.ok(mixed.repositories[1].blockers.some((b) => b.code === 'INVALID_EVIDENCE_CERTIFICATE'));
  assert.ok(mixed.repositories[2].blockers.some((b) => b.code === 'MISSING_AUTHENTICATED_EVIDENCE_CERTIFICATE'));
});
