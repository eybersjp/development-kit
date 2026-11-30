import test from 'node:test';
import assert from 'node:assert/strict';

import { createEvidenceCertificate } from '../runtime/orchestration/index.mjs';
import { buildCrossRepositoryAssuranceView } from '../runtime/control-center/assurance-view.mjs';

const commitSha = 'a'.repeat(40);
const treeSha = 'b'.repeat(40);

test('EA-10 Control Center aggregates evidence-backed cross-repository assurance and fails closed on tampered or blocked repos', () => {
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
  const tamperedCert = { ...validCert, releaseVerdict: 'BLOCKED' };

  const allPass = buildCrossRepositoryAssuranceView({
    repositories: [{ repository: 'eybersjp/development-kit', certificate: validCert, expectedCommitSha: commitSha, expectedTreeSha: treeSha }],
  });
  assert.equal(allPass.overallVerdict, 'AUTHORIZED');
  assert.equal(allPass.totalBlockers, 0);

  const mixed = buildCrossRepositoryAssuranceView({
    repositories: [
      { repository: 'eybersjp/development-kit', certificate: validCert, expectedCommitSha: commitSha, expectedTreeSha: treeSha },
      { repository: 'eybersjp/other-repo', certificate: tamperedCert },
      { repository: 'eybersjp/missing-repo', certificate: null },
    ],
  });
  assert.equal(mixed.overallVerdict, 'BLOCKED');
  assert.equal(mixed.authorizedRepositories, 1);
  assert.equal(mixed.blockedRepositories, 2);
  assert.ok(mixed.repositories[1].blockers.some((b) => b.code === 'INVALID_EVIDENCE_CERTIFICATE'));
  assert.ok(mixed.repositories[2].blockers.some((b) => b.code === 'MISSING_EVIDENCE_CERTIFICATE'));
});
