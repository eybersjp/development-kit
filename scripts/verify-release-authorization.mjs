#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { evaluateReleaseGate } from '../runtime/orchestration/release-gate.mjs';
import { evaluateOrderedCiMatrix } from '../runtime/orchestration/ci-verification-matrix.mjs';
import {
  verifyAuthenticatedEvidenceCertificate,
  digestReleaseEvidence,
} from '../runtime/orchestration/evidence-certificate.mjs';
import { loadExecutionTrustPolicy } from '../runtime/orchestration/execution-authority.mjs';

export function measureGitCandidate(cwd = process.cwd()) {
  const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' });
  const tree = spawnSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd, encoding: 'utf8' });
  if (commit.status !== 0 || tree.status !== 0) {
    throw new Error('Unable to measure authoritative Git HEAD commit and tree');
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
  authority = null,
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
    : measureGitCandidate(cwd);

  // Mandatory Ed25519 cryptographic authentication — never optional.
  if (!raw.signedCertificate || !authority) {
    throw new Error('Authenticated Ed25519 signedCertificate and pinned authority are mandatory for release authorization');
  }
  verifyAuthenticatedEvidenceCertificate({
    signedCertificate: raw.signedCertificate,
    authority,
    expectedCommitSha: measured.commitSha,
    expectedTreeSha: measured.treeSha,
  });

  // Bind release decision directly to the cryptographically verified certificate;
  // unsigned JSON fields cannot override or contradict the signed certificate.
  const signedCert = raw.signedCertificate.certificate;
  if (signedCert.acceptanceState !== 'ACCEPTED' || signedCert.ciPassed !== true
      || signedCert.releaseVerdict !== 'AUTHORIZED' || (signedCert.blockers?.length ?? 0) > 0) {
    throw new Error('Signed evidence certificate does not authorize release (acceptanceState/ciPassed/releaseVerdict/blockers)');
  }
  if (raw.acceptanceState !== signedCert.acceptanceState) {
    throw new Error('Release evidence acceptanceState contradicts signed certificate');
  }
  const actualReleaseEvidenceSha256 = digestReleaseEvidence({
    ownerApproval: raw.ownerApproval ?? null,
    stagingSmoke: raw.stagingSmoke ?? null,
    productionConfig: raw.productionConfig ?? null,
    rollbackPlan: raw.rollbackPlan ?? null,
  });
  if (!signedCert.releaseEvidenceSha256 || signedCert.releaseEvidenceSha256 !== actualReleaseEvidenceSha256) {
    throw new Error('Release evidence (ownerApproval/stagingSmoke/productionConfig/rollbackPlan) is not cryptographically bound to signed certificate');
  }

  // Mandatory ordered CI matrix recomputation — never trust caller-supplied ciMatrix.passed.
  if (!raw.ciMatrixInput) {
    throw new Error('Authoritative ciMatrixInput is mandatory for release authorization');
  }
  const ciMatrix = evaluateOrderedCiMatrix({
    ...raw.ciMatrixInput,
    expectedCommitSha: measured.commitSha,
    expectedTreeSha: measured.treeSha,
  });

  // Never trust a caller-authored verdict/authorized flag; always recompute.
  const gate = evaluateReleaseGate({
    candidateCommitSha: measured.commitSha,
    candidateTreeSha: measured.treeSha,
    acceptanceState: raw.acceptanceState,
    ciMatrix,
    stagingSmoke: raw.stagingSmoke,
    productionConfig: raw.productionConfig,
    rollbackPlan: raw.rollbackPlan,
    ownerApproval: raw.ownerApproval,
  });

  if (gate.verdict !== 'AUTHORIZED') {
    const codes = gate.blockers.map((b) => b.code).join(', ');
    throw new Error(`Release authorization BLOCKED: ${codes}`);
  }
  return gate;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('verify-release-authorization.mjs')) {
  const idx = process.argv.indexOf('--evidence');
  const evidencePath = idx >= 0 ? process.argv[idx + 1] : process.env.DKF_RELEASE_EVIDENCE_PATH;
  const tpIdx = process.argv.indexOf('--trust-policy');
  const trustPolicyPath = tpIdx >= 0 ? process.argv[tpIdx + 1] : process.env.DKF_EXECUTION_TRUST_POLICY_PATH;
  const tagIdx = process.argv.indexOf('--tag');
  const tag = tagIdx >= 0 ? process.argv[tagIdx + 1] : null;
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
    const gate = verifyReleaseAuthorizationFile({ evidencePath, authority });
    process.stdout.write(JSON.stringify(gate, null, 2) + '\n');
  } catch (err) {
    process.stderr.write(`Release authorization failed: ${err.message}\n`);
    process.exit(1);
  }
}
