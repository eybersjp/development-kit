import test from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveDefinitionOfDone,
  validateRequirementTestMapping,
  evaluateApplicableRoles,
  evaluatePolicyWeakening,
  evaluateOrderedCiMatrix,
  evaluateReleaseGate,
  createEvidenceCertificate,
  verifyEvidenceCertificate,
} from '../runtime/orchestration/index.mjs';
import { buildCrossRepositoryAssuranceView } from '../runtime/control-center/assurance-view.mjs';

const commitSha = 'd'.repeat(40);
const treeSha = 'e'.repeat(40);

test('EA-12 defective application fixture: blocks release when app skips tests, weakens CI, fails coverage, or tampers certificate', () => {
  // 1. Defective web-ui + api-service app omits browser/accessibility tests and attempts self-review
  const dod = resolveDefinitionOfDone({ stacks: ['web-ui', 'api-service'], riskLevel: 3 });
  const mapping = validateRequirementTestMapping({
    dod,
    requirements: [{ id: 'REQ-AUTH', critical: true }, { id: 'REQ-UI', critical: true }],
    criteria: [{ id: 'AC-AUTH', requirementId: 'REQ-AUTH' }, { id: 'AC-UI', requirementId: 'REQ-UI' }],
    testMappings: [
      { requirementId: 'REQ-AUTH', criterionId: 'AC-AUTH', testId: 't1', verificationClass: 'unit', status: 'PASS' },
    ],
  });
  assert.equal(mapping.complete, false);
  assert.ok(mapping.blockers.some((b) => b.code === 'UNMAPPED_REQUIREMENT' && b.requirementId === 'REQ-UI'));
  assert.ok(mapping.blockers.some((b) => b.code === 'MISSING_VERIFICATION_CLASS' && b.verificationClass === 'browser'));

  const roles = evaluateApplicableRoles({
    dod,
    implementationActorId: 'dev-agent',
    completedReviews: [{ role: 'code-reviewer', verdict: 'PASS', actorId: 'dev-agent' }],
  });
  assert.equal(roles.complete, false);
  assert.ok(roles.blockers.some((b) => b.code === 'SELF_REVIEW_FORBIDDEN'));

  // 2. Defective app attempts to weaken CI and skip failing tests
  const policy = evaluatePolicyWeakening({
    changedFiles: ['.github/workflows/ci.yml', 'scripts/checkout.test.mjs'],
    fileDiffs: {
      '.github/workflows/ci.yml': '+ continue-on-error: true\n',
      'scripts/checkout.test.mjs': '+ test.skip("payment", () => {});\n',
    },
    actorId: 'dev-agent',
  });
  assert.equal(policy.allowed, false);

  // 3. Out-of-order CI & low coverage
  const ci = evaluateOrderedCiMatrix({
    expectedCommitSha: commitSha,
    expectedTreeSha: treeSha,
    linuxRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-11-30T12:00:00.000Z', completedAt: '2026-11-30T12:05:00.000Z' },
    windowsRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-11-30T12:01:00.000Z', completedAt: '2026-11-30T12:06:00.000Z' },
    coverage: { line: 50, criticalBranch: 40 },
    requireCoverage: true,
    requiredChecks: ['security', 'browser'],
    checkResults: { security: { status: 'FAIL' } },
  });
  assert.equal(ci.passed, false);

  // 4. Release gate blocks
  const gate = evaluateReleaseGate({
    candidateCommitSha: commitSha,
    candidateTreeSha: treeSha,
    acceptanceState: 'BLOCKED',
    ciMatrix: ci,
    stagingSmoke: null,
    productionConfig: { ready: false, unresolvedReleaseRequirements: 1, secretsExposed: true },
    rollbackPlan: null,
    ownerApproval: null,
  });
  assert.equal(gate.verdict, 'BLOCKED');

  // 5. Evidence certificate & Control Center surface blockers truthfully and reject tampering
  const cert = createEvidenceCertificate({
    repository: 'eybersjp/defective-app',
    commitSha,
    treeSha,
    contractId: 'INC-DEFECTIVE',
    runId: 'RUN-DEFECTIVE',
    acceptanceState: 'BLOCKED',
    ciMatrix: ci,
    releaseGate: gate,
  });
  assert.equal(verifyEvidenceCertificate(cert, { expectedCommitSha: commitSha, expectedTreeSha: treeSha }).valid, true);
  assert.throws(() => verifyEvidenceCertificate({ ...cert, releaseVerdict: 'AUTHORIZED' }), /digest mismatch/);
  const view = buildCrossRepositoryAssuranceView({
    repositories: [{ repository: 'eybersjp/defective-app', certificate: cert, expectedCommitSha: commitSha, expectedTreeSha: treeSha }],
  });
  assert.equal(view.overallVerdict, 'BLOCKED');
  assert.ok(view.totalBlockers > 0);
});
