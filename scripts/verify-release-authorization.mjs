#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { verifyAuthenticatedReleaseAuthorization } from '../runtime/orchestration/release-gate.mjs';
import { loadExecutionTrustPolicy } from '../runtime/orchestration/execution-authority.mjs';

export function measureGitCandidate(cwd = process.cwd(), { requireClean = false } = {}) {
  const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' });
  const tree = spawnSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd, encoding: 'utf8' });
  if (commit.status !== 0 || tree.status !== 0) {
    throw new Error('Unable to measure authoritative Git HEAD commit and tree');
  }
  if (requireClean) {
    const status = spawnSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' });
    if (status.status !== 0 || status.stdout.trim() !== '') {
      throw new Error('Dirty working tree: uncommitted changes detected');
    }
  }
  return {
    commitSha: commit.stdout.trim(),
    treeSha: tree.stdout.trim(),
  };
}

// Enforces exact tag-to-HEAD commit equality (rejects ancestor or unrelated tags).
export function verifyTagCommitEquality({ tag, cwd = process.cwd() } = {}) {
  if (typeof tag !== 'string' || !tag.trim()) {
    throw new Error('Tag name is required for tag commit equality verification');
  }
  const normalizedTag = tag.trim().replace(/^refs\/tags\//, '');
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' });
  const tagCommit = spawnSync('git', ['rev-parse', `refs/tags/${normalizedTag}^{commit}`], { cwd, encoding: 'utf8' });
  if (head.status !== 0 || tagCommit.status !== 0) {
    throw new Error(`Unable to resolve HEAD or tag ${normalizedTag}`);
  }
  const headSha = head.stdout.trim();
  const tagSha = tagCommit.stdout.trim();
  if (tagSha !== headSha) {
    throw new Error(`Tag ${normalizedTag} points to ${tagSha}, which does not equal HEAD ${headSha}`);
  }
  return Object.freeze({ tag: normalizedTag, commitSha: headSha, exactMatch: true });
}

export function verifyReleaseAuthorizationFile({
  evidencePath,
  cwd = process.cwd(),
  expectedCommitSha = null,
  expectedTreeSha = null,
  expectedRepository = null,
  authority = null,
  requireClean = false,
  requireCiMatrixBinding = false,
} = {}) {
  if (typeof evidencePath !== 'string' || !evidencePath.trim()) {
    throw new Error('Release authorization evidence path is required');
  }
  const abs = path.resolve(cwd, evidencePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Release authorization evidence file not found: ${abs}`);
  }
  const raw = JSON.parse(fs.readFileSync(abs, 'utf8'));
  const measured = (expectedCommitSha && expectedTreeSha)
    ? { commitSha: expectedCommitSha, treeSha: expectedTreeSha }
    : measureGitCandidate(cwd, { requireClean });

  return verifyAuthenticatedReleaseAuthorization({
    evidence: raw,
    authority,
    expectedCommitSha: measured.commitSha,
    expectedTreeSha: measured.treeSha,
    expectedRepository,
    requireCiMatrixBinding,
  });
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('verify-release-authorization.mjs')) {
  const idx = process.argv.indexOf('--evidence');
  const evidencePath = idx >= 0 ? process.argv[idx + 1] : process.env.DKF_RELEASE_EVIDENCE_PATH;
  const tpIdx = process.argv.indexOf('--trust-policy');
  const trustPolicyPath = tpIdx >= 0 ? process.argv[tpIdx + 1] : process.env.DKF_EXECUTION_TRUST_POLICY_PATH;
  const tagIdx = process.argv.indexOf('--tag');
  const tag = tagIdx >= 0 ? process.argv[tagIdx + 1] : null;
  const repoIdx = process.argv.indexOf('--repository');
  const expectedRepository = repoIdx >= 0 ? process.argv[repoIdx + 1] : (process.env.GITHUB_REPOSITORY || null);
  const requireClean = process.argv.includes('--require-clean') || process.env.DKF_REQUIRE_CLEAN_GIT === '1';
  const requireCiMatrixBinding = process.argv.includes('--require-ci-binding') || process.env.DKF_REQUIRE_CI_BINDING === '1';
  try {
    if (tag) {
      verifyTagCommitEquality({ tag });
    }
    let authority = null;
    if (trustPolicyPath && evidencePath && fs.existsSync(path.resolve(process.cwd(), evidencePath))) {
      const trustPolicy = loadExecutionTrustPolicy({ policyPath: trustPolicyPath });
      const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), evidencePath), 'utf8'));
      const authorityId = raw?.signedCertificate?.authorityId;
      authority = authorityId ? trustPolicy.authorities.get(authorityId) ?? null : null;
    }
    const gate = verifyReleaseAuthorizationFile({ evidencePath, authority, expectedRepository, requireClean, requireCiMatrixBinding });
    process.stdout.write(JSON.stringify(gate, null, 2) + '\n');
  } catch (err) {
    process.stderr.write(`Release authorization failed: ${err.message}\n`);
    process.exit(1);
  }
}
