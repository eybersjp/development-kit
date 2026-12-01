export class CiMatrixError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'CiMatrixError';
    this.details = details;
  }
}

const APPLICABLE_CHECK_KINDS = Object.freeze(['security', 'mutation', 'browser', 'api', 'database']);
const GIT_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseIsoTime(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new CiMatrixError(`${label} must be an ISO timestamp`);
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new CiMatrixError(`${label} is not a valid ISO timestamp`);
  return ms;
}

export function evaluateOrderedCiMatrix({
  linuxRun,
  windowsRun,
  expectedCommitSha,
  expectedTreeSha,
  coverage = null,
  requireCoverage = false,
  minimumCoverage = { line: 80, criticalBranch: 90 },
  requiredChecks = [],
  checkResults = {},
} = {}) {
  if (!GIT_SHA.test(expectedCommitSha ?? '') || !GIT_SHA.test(expectedTreeSha ?? '')) {
    throw new CiMatrixError('Valid expectedCommitSha and expectedTreeSha are required');
  }
  const blockers = [];

  for (const [os, run] of [['linux', linuxRun], ['windows', windowsRun]]) {
    if (!isPlainObject(run)) {
      blockers.push({ code: 'MISSING_CI_RUN', os });
      continue;
    }
    if (run.status !== 'completed' || run.conclusion !== 'success') {
      blockers.push({ code: 'CI_RUN_FAILED', os, status: run.status ?? null, conclusion: run.conclusion ?? null });
    }
    if (run.commitSha !== expectedCommitSha || run.treeSha !== expectedTreeSha) {
      blockers.push({ code: 'CI_COMMIT_OR_TREE_MISMATCH', os });
    }
  }

  if (isPlainObject(linuxRun) && isPlainObject(windowsRun)) {
    if (!linuxRun.completedAt || !windowsRun.startedAt) {
      blockers.push({ code: 'MISSING_CI_ORDERING_TIMESTAMPS', detail: 'linuxRun.completedAt and windowsRun.startedAt are required to prove ordering' });
    } else {
      const linuxEnd = parseIsoTime(linuxRun.completedAt, 'linuxRun.completedAt');
      const winStart = parseIsoTime(windowsRun.startedAt, 'windowsRun.startedAt');
      if (winStart < linuxEnd) {
        blockers.push({ code: 'CI_ORDERING_VIOLATION', detail: 'Windows CI started before Linux CI completed' });
      }
    }
  }

  if (requireCoverage || coverage !== null) {
    if (!isPlainObject(coverage)
        || typeof coverage.line !== 'number' || !Number.isFinite(coverage.line)
        || typeof coverage.criticalBranch !== 'number' || !Number.isFinite(coverage.criticalBranch)) {
      blockers.push({ code: 'MISSING_OR_INVALID_COVERAGE' });
    } else if (coverage.line < 0 || coverage.line > 100 || coverage.criticalBranch < 0 || coverage.criticalBranch > 100) {
      blockers.push({ code: 'INVALID_COVERAGE_RANGE', line: coverage.line, criticalBranch: coverage.criticalBranch });
    } else {
      if (coverage.line < (minimumCoverage.line ?? 80)) {
        blockers.push({ code: 'LINE_COVERAGE_BELOW_THRESHOLD', actual: coverage.line, minimum: minimumCoverage.line ?? 80 });
      }
      if (coverage.criticalBranch < (minimumCoverage.criticalBranch ?? 90)) {
        blockers.push({ code: 'CRITICAL_BRANCH_COVERAGE_BELOW_THRESHOLD', actual: coverage.criticalBranch, minimum: minimumCoverage.criticalBranch ?? 90 });
      }
    }
  }
  for (const [os, run] of [['linux', linuxRun], ['windows', windowsRun]]) {
    if (isPlainObject(run) && ((run.skippedTests ?? 0) > 0 || (run.failedTests ?? 0) > 0)) {
      blockers.push({ code: 'SKIPPED_OR_FAILED_TESTS', os, skippedTests: run.skippedTests ?? 0, failedTests: run.failedTests ?? 0 });
    }
  }

  for (const check of requiredChecks) {
    if (!APPLICABLE_CHECK_KINDS.includes(check)) {
      blockers.push({ code: 'UNKNOWN_APPLICABLE_CHECK', check });
      continue;
    }
    const result = checkResults[check];
    if (!isPlainObject(result)) {
      blockers.push({ code: 'MISSING_APPLICABLE_CHECK', check });
    } else if (result.status !== 'PASS') {
      blockers.push({ code: 'FAILED_APPLICABLE_CHECK', check, status: result.status ?? 'UNKNOWN' });
    }
  }

  return Object.freeze({
    passed: blockers.length === 0,
    blockers: Object.freeze(blockers),
    summary: Object.freeze({
      expectedCommitSha,
      expectedTreeSha,
      linuxPassed: isPlainObject(linuxRun) && linuxRun.conclusion === 'success',
      windowsPassed: isPlainObject(windowsRun) && windowsRun.conclusion === 'success',
      requiredChecks: Object.freeze([...requiredChecks]),
    }),
  });
}
