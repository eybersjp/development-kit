import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveHostTrustPolicyFromEnvironment } from './execution-authority.mjs';

export class AssuranceContextError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AssuranceContextError';
  }
}

export function measureAuthoritativeGitState(rootDir = process.cwd(), { requireClean = false } = {}) {
  const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: rootDir, encoding: 'utf8' });
  const tree = spawnSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: rootDir, encoding: 'utf8' });
  if (commit.status !== 0 || tree.status !== 0) return null;
  if (requireClean) {
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: rootDir, encoding: 'utf8' });
    if (status.status !== 0 || status.stdout.trim() !== '') {
      throw new AssuranceContextError('Dirty working tree: uncommitted changes detected');
    }
  }
  const commitSha = commit.stdout.trim();
  const treeSha = tree.stdout.trim();
  const gitRe = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
  if (!gitRe.test(commitSha) || !gitRe.test(treeSha)) return null;
  return Object.freeze({ commitSha, treeSha });
}

function loadJsonFromAbsoluteNonSymlink(filePath, label) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new AssuranceContextError(`${label} must be an explicit absolute path`);
  }
  let stat;
  try { stat = fs.lstatSync(filePath); } catch { throw new AssuranceContextError(`${label} is missing or unreadable`); }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new AssuranceContextError(`${label} must be a regular non-symlink file`);
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    throw new AssuranceContextError(`${label} JSON is malformed`);
  }
}

// Centralized, independently controlled assurance context resolver.
// Never reads trusted authority keys, policy paths, or expected Git state
// from implementation-agent result payloads.
export function resolveAssuranceContext({
  rootDir = process.cwd(),
  env = process.env,
  explicit = null,
  requireClean = false,
} = {}) {
  const effectiveRequireClean = requireClean === true || env?.DKF_REQUIRE_CLEAN_GIT === '1';
  const executionTrustPolicy = explicit?.executionTrustPolicy ?? resolveHostTrustPolicyFromEnvironment({ env });
  const measuredGitState = measureAuthoritativeGitState(rootDir, { requireClean: effectiveRequireClean });
  if (measuredGitState && explicit?.expectedGitState) {
    if (explicit.expectedGitState.commitSha !== measuredGitState.commitSha
        || explicit.expectedGitState.treeSha !== measuredGitState.treeSha) {
      throw new AssuranceContextError('Explicit expectedGitState disagrees with measured authoritative Git HEAD/tree');
    }
  }
  const expectedGitState = measuredGitState ?? (effectiveRequireClean ? null : (explicit?.expectedGitState ?? null));

  let releaseAuthorization = explicit?.releaseAuthorization ?? null;
  if (!releaseAuthorization && env?.DKF_RELEASE_AUTHORIZATION_PATH) {
    releaseAuthorization = loadJsonFromAbsoluteNonSymlink(
      env.DKF_RELEASE_AUTHORIZATION_PATH,
      'DKF_RELEASE_AUTHORIZATION_PATH',
    );
  }

  const rawBaseRef = explicit?.policyGuardBaseRef ?? env?.DKF_POLICY_GUARD_BASE_REF ?? null;
  const policyGuardBaseRef = typeof rawBaseRef === 'string' && rawBaseRef.trim() ? rawBaseRef.trim() : null;

  return Object.freeze({
    rootDir: path.resolve(rootDir),
    executionTrustPolicy,
    expectedGitState,
    releaseAuthorization,
    policyGuardBaseRef,
  });
}
