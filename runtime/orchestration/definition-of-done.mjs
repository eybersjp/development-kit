export class DefinitionOfDoneError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'DefinitionOfDoneError';
    this.details = details;
  }
}

export const STACK_DOD_PROFILES = Object.freeze({
  general: Object.freeze({
    id: 'general',
    requiredVerificationClasses: Object.freeze(['unit', 'integration']),
    requiredIndependentRoles: Object.freeze(['spec-reviewer', 'code-reviewer']),
    minimumCoverage: Object.freeze({ line: 80, criticalBranch: 90 }),
  }),
  'web-ui': Object.freeze({
    id: 'web-ui',
    requiredVerificationClasses: Object.freeze(['unit', 'integration', 'browser', 'accessibility']),
    requiredIndependentRoles: Object.freeze(['spec-reviewer', 'code-reviewer', 'accessibility-reviewer', 'design-reviewer']),
    minimumCoverage: Object.freeze({ line: 80, criticalBranch: 90 }),
  }),
  'api-service': Object.freeze({
    id: 'api-service',
    requiredVerificationClasses: Object.freeze(['unit', 'integration', 'api-contract', 'security']),
    requiredIndependentRoles: Object.freeze(['spec-reviewer', 'code-reviewer', 'security-reviewer']),
    minimumCoverage: Object.freeze({ line: 80, criticalBranch: 90 }),
  }),
  database: Object.freeze({
    id: 'database',
    requiredVerificationClasses: Object.freeze(['unit', 'integration', 'schema', 'migration']),
    requiredIndependentRoles: Object.freeze(['spec-reviewer', 'code-reviewer', 'architecture-reviewer', 'security-reviewer']),
    minimumCoverage: Object.freeze({ line: 80, criticalBranch: 90 }),
  }),
  'cli-library': Object.freeze({
    id: 'cli-library',
    requiredVerificationClasses: Object.freeze(['unit', 'integration', 'command']),
    requiredIndependentRoles: Object.freeze(['spec-reviewer', 'code-reviewer']),
    minimumCoverage: Object.freeze({ line: 80, criticalBranch: 90 }),
  }),
  mobile: Object.freeze({
    id: 'mobile',
    requiredVerificationClasses: Object.freeze(['unit', 'integration', 'ui-runtime', 'accessibility']),
    requiredIndependentRoles: Object.freeze(['spec-reviewer', 'code-reviewer', 'accessibility-reviewer', 'design-reviewer']),
    minimumCoverage: Object.freeze({ line: 80, criticalBranch: 90 }),
  }),
  infrastructure: Object.freeze({
    id: 'infrastructure',
    requiredVerificationClasses: Object.freeze(['configuration', 'security', 'smoke']),
    requiredIndependentRoles: Object.freeze(['spec-reviewer', 'code-reviewer', 'security-reviewer', 'architecture-reviewer']),
    minimumCoverage: Object.freeze({ line: 80, criticalBranch: 90 }),
  }),
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new DefinitionOfDoneError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

export function resolveDefinitionOfDone({
  stacks = ['general'],
  customProfiles = {},
  riskLevel = 1,
  exceptions = [],
} = {}) {
  if (!Array.isArray(stacks) || stacks.length === 0) {
    throw new DefinitionOfDoneError('stacks must be a non-empty array');
  }
  if (!Number.isSafeInteger(riskLevel) || riskLevel < 1 || riskLevel > 5) {
    throw new DefinitionOfDoneError('riskLevel must be an integer between 1 and 5');
  }
  if (!Array.isArray(exceptions)) {
    throw new DefinitionOfDoneError('exceptions must be an array');
  }

  const classes = new Set();
  const roles = new Set();
  let lineFloor = 0;
  let criticalBranchFloor = 0;
  const resolvedStacks = [];

  for (const rawStack of stacks) {
    const stackId = nonEmptyString(rawStack, 'stack id');
    const builtIn = STACK_DOD_PROFILES[stackId];
    if (builtIn && Object.hasOwn(customProfiles, stackId)) {
      throw new DefinitionOfDoneError(`Custom profile cannot override built-in stack DoD profile: ${stackId}`);
    }
    const profile = builtIn ?? customProfiles[stackId];
    if (!isPlainObject(profile)) {
      throw new DefinitionOfDoneError(`Unknown stack DoD profile: ${stackId}`);
    }
    if (!builtIn) {
      if (!Array.isArray(profile.requiredVerificationClasses) || profile.requiredVerificationClasses.length === 0
          || !Array.isArray(profile.requiredIndependentRoles) || profile.requiredIndependentRoles.length === 0) {
        throw new DefinitionOfDoneError(`Custom stack DoD profile ${stackId} must declare non-empty verification classes and independent roles`);
      }
      if ((profile.minimumCoverage?.line ?? 0) < 80 || (profile.minimumCoverage?.criticalBranch ?? 0) < 90) {
        throw new DefinitionOfDoneError(`Custom stack DoD profile ${stackId} cannot weaken minimum coverage floors below 80/90`);
      }
    }
    resolvedStacks.push(stackId);
    for (const cls of profile.requiredVerificationClasses ?? []) classes.add(nonEmptyString(cls, 'verification class'));
    for (const role of profile.requiredIndependentRoles ?? []) roles.add(nonEmptyString(role, 'independent role'));
    lineFloor = Math.max(lineFloor, profile.minimumCoverage?.line ?? 80);
    criticalBranchFloor = Math.max(criticalBranchFloor, profile.minimumCoverage?.criticalBranch ?? 90);
  }

  if (riskLevel >= 3) {
    roles.add('security-reviewer');
    roles.add('architecture-reviewer');
    classes.add('security');
  }

  const appliedExceptions = [];
  for (const ex of exceptions) {
    if (!isPlainObject(ex) || ex.approved !== true || !nonEmptyString(ex.id, 'exception.id')
        || !nonEmptyString(ex.approvalId, 'exception.approvalId')
        || !nonEmptyString(ex.reason, 'exception.reason')
        || !['verification-class', 'role'].includes(ex.kind)) {
      throw new DefinitionOfDoneError('Every DoD exception must be explicitly approved with id, approvalId, kind, and reason');
    }
    const target = nonEmptyString(ex.target, 'exception.target');
    const targetSet = ex.kind === 'verification-class' ? classes : roles;
    if (!targetSet.has(target)) {
      throw new DefinitionOfDoneError(`DoD exception target is not present in resolved profile: ${target}`);
    }
    targetSet.delete(target);
    appliedExceptions.push(Object.freeze({
      id: ex.id.trim(),
      approvalId: ex.approvalId.trim(),
      kind: ex.kind,
      target,
      reason: ex.reason.trim(),
    }));
  }

  return Object.freeze({
    schemaVersion: '1.0.0',
    stacks: Object.freeze([...new Set(resolvedStacks)].sort()),
    riskLevel,
    requiredVerificationClasses: Object.freeze([...classes].sort()),
    requiredIndependentRoles: Object.freeze([...roles].sort()),
    minimumCoverage: Object.freeze({ line: lineFloor, criticalBranch: criticalBranchFloor }),
    appliedExceptions: Object.freeze(appliedExceptions),
  });
}

export function validateRequirementTestMapping({
  dod,
  requirements = [],
  criteria = [],
  testMappings = [],
} = {}) {
  if (!isPlainObject(dod) || !Array.isArray(dod.requiredVerificationClasses)) {
    throw new DefinitionOfDoneError('Valid resolved Definition of Done is required');
  }
  if (!Array.isArray(requirements) || requirements.length === 0) {
    throw new DefinitionOfDoneError('requirements must be a non-empty array');
  }
  if (!Array.isArray(criteria) || !Array.isArray(testMappings)) {
    throw new DefinitionOfDoneError('criteria and testMappings must be arrays');
  }

  const reqMap = new Map();
  for (const req of requirements) {
    const id = nonEmptyString(req?.id, 'requirement.id');
    if (reqMap.has(id)) throw new DefinitionOfDoneError(`Duplicate requirement id: ${id}`);
    reqMap.set(id, { id, critical: req.critical === true });
  }
  const critMap = new Map();
  for (const c of criteria) {
    const id = nonEmptyString(c?.id, 'criterion.id');
    critMap.set(id, {
      id,
      requirementId: typeof c.requirementId === 'string' && c.requirementId.trim() ? c.requirementId.trim() : null,
      requiredEvidence: c.requiredEvidence !== false,
    });
  }

  const blockers = [];
  const mappingsByReq = new Map();
  const passedCriteria = new Set();
  const passedClasses = new Set();

  for (const mapping of testMappings) {
    if (!isPlainObject(mapping)) {
      blockers.push({ code: 'INVALID_TEST_MAPPING' });
      continue;
    }
    const reqId = typeof mapping.requirementId === 'string' ? mapping.requirementId.trim() : '';
    const critId = typeof mapping.criterionId === 'string' ? mapping.criterionId.trim() : '';
    const testId = typeof mapping.testId === 'string' ? mapping.testId.trim() : '';
    const vClass = typeof mapping.verificationClass === 'string' ? mapping.verificationClass.trim() : '';
    const status = typeof mapping.status === 'string' ? mapping.status.trim().toUpperCase() : '';

    const crit = critMap.get(critId);
    if (!reqMap.has(reqId) || !crit || !testId || !vClass) {
      blockers.push({ code: 'ORPHAN_TEST_MAPPING', requirementId: reqId || null, criterionId: critId || null, testId: testId || null });
      continue;
    }
    if (crit.requirementId && crit.requirementId !== reqId) {
      blockers.push({ code: 'CRITERION_REQUIREMENT_MISMATCH', criterionId: critId, expectedRequirementId: crit.requirementId, actualRequirementId: reqId });
      continue;
    }
    if (!mappingsByReq.has(reqId)) mappingsByReq.set(reqId, []);
    mappingsByReq.get(reqId).push({ critId, testId, vClass, status });

    if (status === 'PASS') {
      passedClasses.add(vClass);
      passedCriteria.add(critId);
    } else {
      blockers.push({ code: 'FAILED_MAPPED_TEST', requirementId: reqId, criterionId: critId, testId, status });
    }
  }

  for (const [critId, crit] of critMap.entries()) {
    if (crit.requiredEvidence && !passedCriteria.has(critId)) {
      blockers.push({ code: 'UNMAPPED_CRITERION', criterionId: critId });
    }
  }

  let mappedRequirements = 0;
  let passedRequirements = 0;
  let criticalTotal = 0;
  let criticalPassed = 0;

  for (const [reqId, req] of reqMap.entries()) {
    if (req.critical) criticalTotal += 1;
    const entries = mappingsByReq.get(reqId) ?? [];
    if (entries.length === 0) {
      blockers.push({ code: 'UNMAPPED_REQUIREMENT', requirementId: reqId });
      if (req.critical) blockers.push({ code: 'CRITICAL_JOURNEY_UNVERIFIED', requirementId: reqId });
      continue;
    }
    mappedRequirements += 1;
    const allPass = entries.every((e) => e.status === 'PASS');
    if (allPass) {
      passedRequirements += 1;
      if (req.critical) criticalPassed += 1;
    } else if (req.critical) {
      blockers.push({ code: 'CRITICAL_JOURNEY_UNVERIFIED', requirementId: reqId });
    }
  }

  for (const requiredClass of dod.requiredVerificationClasses) {
    if (!passedClasses.has(requiredClass)) {
      blockers.push({ code: 'MISSING_VERIFICATION_CLASS', verificationClass: requiredClass });
    }
  }

  return Object.freeze({
    complete: blockers.length === 0,
    blockers: Object.freeze(blockers),
    coverage: Object.freeze({
      totalRequirements: reqMap.size,
      mappedRequirements,
      passedRequirements,
      criticalTotal,
      criticalPassed,
    }),
  });
}

export function evaluateApplicableRoles({
  dod,
  completedReviews = [],
  implementationActorId = null,
} = {}) {
  if (!isPlainObject(dod) || !Array.isArray(dod.requiredIndependentRoles)) {
    throw new DefinitionOfDoneError('Valid resolved Definition of Done is required');
  }
  if (!Array.isArray(completedReviews)) {
    throw new DefinitionOfDoneError('completedReviews must be an array');
  }

  const blockers = [];
  const passedRoles = new Set();

  for (const review of completedReviews) {
    if (!isPlainObject(review) || typeof review.role !== 'string') {
      blockers.push({ code: 'INVALID_REVIEW_ENTRY' });
      continue;
    }
    const actorId = typeof review.actorId === 'string' && review.actorId.trim() ? review.actorId.trim() : null;
    if (!actorId) {
      blockers.push({ code: 'MISSING_REVIEWER_ACTOR_ID', role: review.role });
      continue;
    }
    if (implementationActorId && actorId === implementationActorId) {
      blockers.push({ code: 'SELF_REVIEW_FORBIDDEN', role: review.role, actorId });
      continue;
    }
    if (review.verdict === 'PASS') {
      passedRoles.add(review.role);
    } else {
      blockers.push({ code: 'INDEPENDENT_ROLE_FAILED', role: review.role, verdict: review.verdict ?? 'UNKNOWN' });
    }
  }

  const missingRoles = [];
  for (const role of dod.requiredIndependentRoles) {
    if (!passedRoles.has(role)) {
      missingRoles.push(role);
      blockers.push({ code: 'MISSING_APPLICABLE_INDEPENDENT_ROLE', role });
    }
  }

  return Object.freeze({
    complete: blockers.length === 0,
    missingRoles: Object.freeze(missingRoles),
    blockers: Object.freeze(blockers),
  });
}
