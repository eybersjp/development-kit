import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateReleaseGate } from '../runtime/orchestration/index.mjs';

const commitSha = 'a'.repeat(40);
const treeSha = 'b'.repeat(40);

test('EA-08 authorizes release only when acceptance, CI, staging smoke, prod config, rollback, and owner approval all pass', () => {
  const res = evaluateReleaseGate({
    candidateCommitSha: commitSha,
    candidateTreeSha: treeSha,
    acceptanceState: 'ACCEPTED',
    ciMatrix: { passed: true },
    stagingSmoke: { status: 'PASS', commitSha, treeSha, environment: 'staging-eu' },
    productionConfig: { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false },
    rollbackPlan: { verified: true, previousVersion: '0.12.1', procedure: 'npm dist-tag + git revert', maxRollbackMinutes: 10 },
    ownerApproval: { approved: true, approverId: 'owner-jp', commitSha, treeSha },
  });
  assert.equal(res.verdict, 'AUTHORIZED');
  assert.deepEqual(res.blockers, []);
});

test('EA-08 fails closed when staging smoke is stale, prod config has unresolved requirements, rollback unverified, or owner approval missing', () => {
  const res = evaluateReleaseGate({
    candidateCommitSha: commitSha,
    candidateTreeSha: treeSha,
    acceptanceState: 'ACCEPTED',
    ciMatrix: { passed: true },
    stagingSmoke: { status: 'PASS', commitSha: 'c'.repeat(40), treeSha, environment: 'staging-eu' },
    productionConfig: { ready: false, unresolvedReleaseRequirements: 2, secretsExposed: false },
    rollbackPlan: { verified: false, previousVersion: '0.12.1', procedure: 'revert', maxRollbackMinutes: 10 },
    ownerApproval: null,
  });
  assert.equal(res.verdict, 'BLOCKED');
  assert.ok(res.blockers.some((b) => b.code === 'STAGING_SMOKE_FAILED_OR_STALE'));
  assert.ok(res.blockers.some((b) => b.code === 'PRODUCTION_CONFIG_NOT_READY'));
  assert.ok(res.blockers.some((b) => b.code === 'ROLLBACK_PLAN_INCOMPLETE'));
  assert.ok(res.blockers.some((b) => b.code === 'MISSING_OWNER_RELEASE_APPROVAL'));
});
