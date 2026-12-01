import test from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveDefinitionOfDone,
  validateRequirementTestMapping,
  evaluateApplicableRoles,
} from '../runtime/orchestration/index.mjs';

test('EA-05 resolves stack-aware DoD profiles and risk escalation deterministically', () => {
  const dod = resolveDefinitionOfDone({ stacks: ['web-ui', 'api-service'], riskLevel: 3 });
  assert.deepEqual(dod.stacks, ['api-service', 'web-ui']);
  assert.ok(dod.requiredVerificationClasses.includes('browser'));
  assert.ok(dod.requiredVerificationClasses.includes('accessibility'));
  assert.ok(dod.requiredVerificationClasses.includes('api-contract'));
  assert.ok(dod.requiredVerificationClasses.includes('security'));
  assert.ok(dod.requiredIndependentRoles.includes('accessibility-reviewer'));
  assert.ok(dod.requiredIndependentRoles.includes('design-reviewer'));
  assert.ok(dod.requiredIndependentRoles.includes('security-reviewer'));
  assert.ok(dod.requiredIndependentRoles.includes('architecture-reviewer'));
  assert.equal(dod.minimumCoverage.line, 80);
  assert.equal(dod.minimumCoverage.criticalBranch, 90);
});

test('EA-05 rejects unapproved exceptions and unknown stack profiles', () => {
  assert.throws(() => resolveDefinitionOfDone({ stacks: ['nonexistent-stack'] }), /Unknown stack DoD profile/);
  assert.throws(
    () => resolveDefinitionOfDone({
      stacks: ['web-ui'],
      exceptions: [{ id: 'EX-1', kind: 'role', target: 'design-reviewer', approved: false, approvalId: 'APP-1', reason: 'skip' }],
    }),
    /explicitly approved/,
  );

  const withApproved = resolveDefinitionOfDone({
    stacks: ['web-ui'],
    exceptions: [{ id: 'EX-1', kind: 'role', target: 'design-reviewer', approved: true, approvalId: 'APP-1', reason: 'headless widget' }],
  });
  assert.ok(!withApproved.requiredIndependentRoles.includes('design-reviewer'));
  assert.equal(withApproved.appliedExceptions.length, 1);
});

test('EA-05 requirement-to-test mapping passes only when all requirements, critical journeys, and DoD classes are covered', () => {
  const dod = resolveDefinitionOfDone({ stacks: ['cli-library'], riskLevel: 1 });
  const requirements = [
    { id: 'REQ-1', statement: 'CLI parses flags', critical: true },
    { id: 'REQ-2', statement: 'Integration runs cleanly', critical: false },
  ];
  const criteria = [{ id: 'AC-1' }, { id: 'AC-2' }];

  const pass = validateRequirementTestMapping({
    dod,
    requirements,
    criteria,
    testMappings: [
      { requirementId: 'REQ-1', criterionId: 'AC-1', testId: 't-unit-1', verificationClass: 'unit', status: 'PASS' },
      { requirementId: 'REQ-1', criterionId: 'AC-1', testId: 't-cmd-1', verificationClass: 'command', status: 'PASS' },
      { requirementId: 'REQ-2', criterionId: 'AC-2', testId: 't-int-1', verificationClass: 'integration', status: 'PASS' },
    ],
  });
  assert.equal(pass.complete, true);
  assert.equal(pass.coverage.criticalPassed, 1);
  assert.equal(pass.coverage.passedRequirements, 2);

  // Missing requirement & missing verification class fail closed
  const fail = validateRequirementTestMapping({
    dod,
    requirements,
    criteria,
    testMappings: [
      { requirementId: 'REQ-2', criterionId: 'AC-2', testId: 't-int-1', verificationClass: 'integration', status: 'PASS' },
    ],
  });
  assert.equal(fail.complete, false);
  assert.ok(fail.blockers.some((b) => b.code === 'UNMAPPED_REQUIREMENT' && b.requirementId === 'REQ-1'));
  assert.ok(fail.blockers.some((b) => b.code === 'CRITICAL_JOURNEY_UNVERIFIED' && b.requirementId === 'REQ-1'));
  assert.ok(fail.blockers.some((b) => b.code === 'MISSING_VERIFICATION_CLASS' && b.verificationClass === 'unit'));
});

test('EA-05 applicable independent roles reject self-review and missing roles', () => {
  const dod = resolveDefinitionOfDone({ stacks: ['database'], riskLevel: 2 });
  const selfReview = evaluateApplicableRoles({
    dod,
    implementationActorId: 'agent-impl-1',
    completedReviews: [
      { role: 'spec-reviewer', verdict: 'PASS', actorId: 'agent-rev-1' },
      { role: 'code-reviewer', verdict: 'PASS', actorId: 'agent-impl-1' },
      { role: 'architecture-reviewer', verdict: 'PASS', actorId: 'agent-rev-2' },
      { role: 'security-reviewer', verdict: 'PASS', actorId: 'agent-rev-3' },
    ],
  });
  assert.equal(selfReview.complete, false);
  assert.ok(selfReview.blockers.some((b) => b.code === 'SELF_REVIEW_FORBIDDEN' && b.role === 'code-reviewer'));
  assert.ok(selfReview.missingRoles.includes('code-reviewer'));

  const valid = evaluateApplicableRoles({
    dod,
    implementationActorId: 'agent-impl-1',
    completedReviews: [
      { role: 'spec-reviewer', verdict: 'PASS', actorId: 'agent-rev-1' },
      { role: 'code-reviewer', verdict: 'PASS', actorId: 'agent-rev-4' },
      { role: 'architecture-reviewer', verdict: 'PASS', actorId: 'agent-rev-2' },
      { role: 'security-reviewer', verdict: 'PASS', actorId: 'agent-rev-3' },
    ],
  });
  assert.equal(valid.complete, true);
  assert.deepEqual(valid.missingRoles, []);
});

test('EA-05 Codex remediation: rejects custom built-in override, mistyped exception, unmapped criterion, and anonymous review', () => {
  // Custom profile cannot override built-in
  assert.throws(
    () => resolveDefinitionOfDone({ stacks: ['web-ui'], customProfiles: { 'web-ui': { requiredVerificationClasses: [] } } }),
    /cannot override built-in/,
  );
  // Mistyped exception target rejected
  assert.throws(
    () => resolveDefinitionOfDone({
      stacks: ['cli-library'],
      exceptions: [{ id: 'EX-2', kind: 'role', target: 'nonexistent-role', approved: true, approvalId: 'APP-2', reason: 'typo' }],
    }),
    /not present in resolved profile/,
  );
  // Unmapped criterion and criterion.requirementId mismatch fail closed
  const dod = resolveDefinitionOfDone({ stacks: ['cli-library'], riskLevel: 1 });
  const unmappedCrit = validateRequirementTestMapping({
    dod,
    requirements: [{ id: 'REQ-1', critical: true }],
    criteria: [{ id: 'AC-1', requirementId: 'REQ-1' }, { id: 'AC-2', requirementId: 'REQ-1' }],
    testMappings: [
      { requirementId: 'REQ-1', criterionId: 'AC-1', testId: 't1', verificationClass: 'unit', status: 'PASS' },
      { requirementId: 'REQ-1', criterionId: 'AC-1', testId: 't2', verificationClass: 'integration', status: 'PASS' },
      { requirementId: 'REQ-1', criterionId: 'AC-1', testId: 't3', verificationClass: 'command', status: 'PASS' },
    ],
  });
  assert.equal(unmappedCrit.complete, false);
  assert.ok(unmappedCrit.blockers.some((b) => b.code === 'UNMAPPED_CRITERION' && b.criterionId === 'AC-2'));

  // Anonymous review (missing actorId) rejected
  const anon = evaluateApplicableRoles({
    dod,
    implementationActorId: 'impl-1',
    completedReviews: [
      { role: 'spec-reviewer', verdict: 'PASS' },
      { role: 'code-reviewer', verdict: 'PASS', actorId: 'rev-2' },
    ],
  });
  assert.equal(anon.complete, false);
  assert.ok(anon.blockers.some((b) => b.code === 'MISSING_REVIEWER_ACTOR_ID' && b.role === 'spec-reviewer'));
});
