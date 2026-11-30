import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluatePolicyWeakening } from '../runtime/orchestration/index.mjs';

test('EA-06 blocks unauthorized CI workflow modification, continue-on-error, and test skips', () => {
  const result = evaluatePolicyWeakening({
    changedFiles: ['.github/workflows/ci.yml', 'scripts/auth.test.mjs'],
    fileDiffs: {
      '.github/workflows/ci.yml': '+ continue-on-error: true\n- needs: ubuntu\n',
      'scripts/auth.test.mjs': '+ test.skip("bypass auth", () => {});\n',
    },
    actorId: 'agent-1',
  });
  assert.equal(result.allowed, false);
  assert.ok(result.blockers.some((b) => b.code === 'CI_CONTINUE_ON_ERROR_ADDED'));
  assert.ok(result.blockers.some((b) => b.code === 'CI_NEEDS_REMOVED'));
  assert.ok(result.blockers.some((b) => b.code === 'UNAUTHORIZED_CI_WORKFLOW_CHANGE'));
  assert.ok(result.blockers.some((b) => b.code === 'TEST_SKIP_INTRODUCED'));
});

test('EA-06 blocks unauthorized deletion of test suites and rejects self-approval', () => {
  const contract = { contractId: 'INC-EA06', sourceFingerprint: 'sha256:' + 'a'.repeat(64) };
  const selfApproved = evaluatePolicyWeakening({
    deletedFiles: ['scripts/security.test.mjs'],
    actorId: 'agent-1',
    contract,
    approvals: [{
      id: 'APP-SELF',
      approved: true,
      approverId: 'agent-1',
      contractId: contract.contractId,
      sourceFingerprint: contract.sourceFingerprint,
      surfaces: ['test-suite'],
    }],
  });
  assert.equal(selfApproved.allowed, false);
  assert.ok(selfApproved.blockers.some((b) => b.code === 'UNAUTHORIZED_PROTECTED_DELETION'));

  const ownerApproved = evaluatePolicyWeakening({
    deletedFiles: ['scripts/security.test.mjs'],
    actorId: 'agent-1',
    contract,
    approvals: [{
      id: 'APP-OWNER',
      approved: true,
      approverId: 'owner-1',
      contractId: contract.contractId,
      sourceFingerprint: contract.sourceFingerprint,
      surfaces: ['test-suite'],
    }],
  });
  assert.equal(ownerApproved.allowed, true);
  assert.deepEqual(ownerApproved.blockers, []);
});
