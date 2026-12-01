import { spawnSync } from 'node:child_process';

export class PolicyGuardError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'PolicyGuardError';
    this.details = details;
  }
}

const PROTECTED_PATTERNS = Object.freeze([
  { surface: 'ci-workflow', pattern: /^\.github\/workflows\/.+\.ya?ml$/i },
  { surface: 'test-suite', pattern: /(?:^|\/)(?:tests?|__tests__|scripts)\/.*\.test\.[cm]?[jt]sx?$/i },
  { surface: 'policy-manifest', pattern: /^(?:AGENTS\.md|package\.json|docs\/engineering-assurance-.*\.json)$/i },
]);

const WEAKENING_SIGNATURES = Object.freeze({
  'ci-workflow': [
    { code: 'CI_CONTINUE_ON_ERROR_ADDED', pattern: /^\+.*\bcontinue-on-error\s*:\s*true\b/im },
    { code: 'CI_IF_FALSE_ADDED', pattern: /^\+.*\bif\s*:\s*false\b/im },
    { code: 'CI_NEEDS_REMOVED', pattern: /^-\s*needs\s*:/im },
  ],
  'test-suite': [
    { code: 'TEST_SKIP_INTRODUCED', pattern: /^\+.*\b(?:test\.skip|it\.skip|describe\.skip|xit|xdescribe|skip:\s*true)\b/m },
    { code: 'TEST_TODO_INTRODUCED', pattern: /^\+.*\b(?:test\.todo|it\.todo|todo:\s*true)\b/m },
    { code: 'ALWAYS_TRUE_ASSERTION_ADDED', pattern: /^\+.*(?:assert\.ok\(\s*true\s*\)|assert\.(?:strictEqual|equal)\(\s*true\s*,\s*true\s*\)|expect\(\s*true\s*\)\.toBe\(\s*true\s*\))/m },
    { code: 'ASSERTION_DELETED', pattern: /^-.*\b(?:assert\.[a-zA-Z]+\(|expect\()/m },
    { code: 'TEST_EARLY_RETURN_ADDED', pattern: /^\+\s*return\s*;/m },
  ],
  'policy-manifest': [
    { code: 'RELEASE_VALIDATE_SCRIPT_REMOVED', pattern: /^-\s*"release:validate"\s*:/m },
    { code: 'COVERAGE_THRESHOLD_MODIFIED', pattern: /^[-+].*\b(?:minimumCoverage|criticalBranch)\b/m },
    { code: 'ACCEPTANCE_CRITERIA_MODIFIED', pattern: /^[-+].*"acceptanceCriteria"\s*:/m },
  ],
});

function normalizePath(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function classifyProtectedSurface(filePath) {
  const normalized = normalizePath(filePath);
  for (const entry of PROTECTED_PATTERNS) {
    if (entry.pattern.test(normalized)) return entry.surface;
  }
  return null;
}

function hasValidPolicyApproval({ surface, filePath, approvals = [], actorId = null, contract = null }) {
  const normalized = normalizePath(filePath);
  return approvals.some((app) => {
    if (!app || typeof app !== 'object' || app.approved !== true) return false;
    if (typeof app.id !== 'string' || !app.id.trim()) return false;
    if (typeof app.approverId !== 'string' || !app.approverId.trim()) return false;
    if (actorId && app.approverId.trim() === actorId) return false;
    if (contract) {
      if (app.contractId !== contract.contractId || app.sourceFingerprint !== contract.sourceFingerprint) return false;
    }
    const scopes = Array.isArray(app.surfaces) ? app.surfaces : [];
    const files = Array.isArray(app.files) ? app.files.map(normalizePath) : [];
    return scopes.includes(surface) || files.includes(normalized);
  });
}

export function evaluatePolicyWeakening({
  changedFiles = [],
  deletedFiles = [],
  fileDiffs = {},
  approvals = [],
  actorId = null,
  contract = null,
} = {}) {
  if (!Array.isArray(changedFiles) || !Array.isArray(deletedFiles) || !Array.isArray(approvals)) {
    throw new PolicyGuardError('changedFiles, deletedFiles, and approvals must be arrays');
  }

  const blockers = [];
  const protectedChanges = [];

  for (const rawFile of deletedFiles) {
    const file = normalizePath(rawFile);
    const surface = classifyProtectedSurface(file);
    if (!surface) continue;
    protectedChanges.push({ file, surface, kind: 'deleted' });
    if (!hasValidPolicyApproval({ surface, filePath: file, approvals, actorId, contract })) {
      blockers.push({ code: 'UNAUTHORIZED_PROTECTED_DELETION', surface, file });
    }
  }

  for (const rawFile of changedFiles) {
    const file = normalizePath(rawFile);
    const surface = classifyProtectedSurface(file);
    if (!surface) continue;
    protectedChanges.push({ file, surface, kind: 'modified' });

    const diff = typeof fileDiffs[rawFile] === 'string'
      ? fileDiffs[rawFile]
      : typeof fileDiffs[file] === 'string'
        ? fileDiffs[file]
        : '';

    const approved = hasValidPolicyApproval({ surface, filePath: file, approvals, actorId, contract });
    const signatures = WEAKENING_SIGNATURES[surface] ?? [];
    for (const sig of signatures) {
      if (diff && sig.pattern.test(diff) && !approved) {
        blockers.push({ code: sig.code, surface, file });
      }
    }
    if (surface === 'ci-workflow' && !approved) {
      blockers.push({ code: 'UNAUTHORIZED_CI_WORKFLOW_CHANGE', surface, file });
    }
  }

  return Object.freeze({
    allowed: blockers.length === 0,
    protectedChanges: Object.freeze(protectedChanges),
    blockers: Object.freeze(blockers),
  });
}

// Derives changed files, deleted files, and exact diffs from authoritative Git
// state rather than trusting a caller-supplied inventory.
export function evaluateGitPolicyWeakening({
  cwd = process.cwd(),
  baseRef = 'HEAD~1',
  headRef = 'HEAD',
  approvals = [],
  actorId = null,
  contract = null,
} = {}) {
  const status = spawnSync('git', ['diff', '--name-status', baseRef, headRef], { cwd, encoding: 'utf8' });
  if (status.status !== 0) {
    throw new PolicyGuardError(`Unable to compute authoritative Git diff between ${baseRef} and ${headRef}`);
  }
  const changedFiles = [];
  const deletedFiles = [];
  const fileDiffs = {};
  for (const line of status.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const code = parts[0];
    if (code === 'D') {
      deletedFiles.push(parts[1]);
    } else if (code.startsWith('R') && parts.length >= 3) {
      // Rename: treat old path as deleted and new path as modified so protected
      // files cannot be moved out of protected paths without approval.
      deletedFiles.push(parts[1]);
      changedFiles.push(parts[2]);
      const diff = spawnSync('git', ['diff', '-U0', baseRef, headRef, '--', parts[1], parts[2]], { cwd, encoding: 'utf8' });
      if (diff.status !== 0) throw new PolicyGuardError(`Failed to compute authoritative Git diff for renamed file ${parts[1]} -> ${parts[2]}`);
      fileDiffs[parts[2]] = diff.stdout;
    } else {
      const filePath = parts[parts.length - 1];
      changedFiles.push(filePath);
      const diff = spawnSync('git', ['diff', '-U0', baseRef, headRef, '--', filePath], { cwd, encoding: 'utf8' });
      if (diff.status !== 0) throw new PolicyGuardError(`Failed to compute authoritative Git diff for ${filePath}`);
      fileDiffs[filePath] = diff.stdout;
    }
  }
  return evaluatePolicyWeakening({ changedFiles, deletedFiles, fileDiffs, approvals, actorId, contract });
}
