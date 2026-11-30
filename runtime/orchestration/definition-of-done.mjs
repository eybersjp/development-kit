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
    const profile = customProfiles[stackId] ?? STACK_DOD_PROFILES[stackId];
    if (!isPlainObject(profile)) {
      throw new DefinitionOfDoneError(`Unknown stack DoD profile: ${stackId}`);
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
    if (ex.kind === 'verification-class') classes.delete(target);
    if (ex.kind === 'role') roles.delete(target);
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
  const critSet = new Set(criteria.map((c) => nonEmptyString(c?.id, 'criterion.id')));

  const blockers = [];
  const mappingsByReq = new Map();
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

    if (!reqMap.has(reqId) || !critSet.has(critId) || !testId || !vClass) {
      blockers.push({ code: 'ORPHAN_TEST_MAPPING', requirementId: reqId || null, criterionId: critId || null, testId: testId || null });
      continue;
    }
    if (!mappingsByReq.has(reqId)) mappingsByReq.set(reqId, []);
    mappingsByReq.get(reqId).push({ critId, testId, vClass, status });

    if (status === 'PASS') {
      passedClasses.add(vClass);
    } else {
      blockers.push({ code: 'FAILED_MAPPED_TEST', requirementId: reqId, criterionId: critId, testId, status });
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
    if (implementationActorId && review.actorId && review.actorId === implementationActorId) {
      blockers.push({ code: 'SELF_REVIEW_FORBIDDEN', role: review.role, actorId: review.actorId });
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
