import { digestReleaseEvidence } from './evidence-certificate.mjs';

export class ReleaseGateError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'ReleaseGateError';
    this.details = details;
  }
}

const GIT_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function evaluateReleaseGate({
  candidateCommitSha,
  candidateTreeSha,
  acceptanceState,
  ciMatrix,
  stagingSmoke,
  productionConfig,
  rollbackPlan,
  ownerApproval,
} = {}) {
  if (!GIT_SHA.test(candidateCommitSha ?? '') || !GIT_SHA.test(candidateTreeSha ?? '')) {
    throw new ReleaseGateError('Valid candidateCommitSha and candidateTreeSha are required');
  }

  const blockers = [];

  if (acceptanceState !== 'ACCEPTED') {
    blockers.push({ code: 'ACCEPTANCE_NOT_ACCEPTED', actual: acceptanceState ?? null });
  }
  if (!isPlainObject(ciMatrix) || ciMatrix.passed !== true) {
    blockers.push({ code: 'CI_MATRIX_FAILED' });
  }
  if (!isPlainObject(stagingSmoke) || stagingSmoke.status !== 'PASS'
      || stagingSmoke.commitSha !== candidateCommitSha || stagingSmoke.treeSha !== candidateTreeSha
      || typeof stagingSmoke.environment !== 'string' || !stagingSmoke.environment.trim()) {
    blockers.push({ code: 'STAGING_SMOKE_FAILED_OR_STALE' });
  }
  if (!isPlainObject(productionConfig) || productionConfig.ready !== true
      || productionConfig.unresolvedReleaseRequirements !== 0 || productionConfig.secretsExposed !== false) {
    blockers.push({ code: 'PRODUCTION_CONFIG_NOT_READY' });
  }
  if (!isPlainObject(rollbackPlan) || rollbackPlan.verified !== true
      || typeof rollbackPlan.previousVersion !== 'string' || !rollbackPlan.previousVersion.trim()
      || typeof rollbackPlan.procedure !== 'string' || !rollbackPlan.procedure.trim()
      || typeof rollbackPlan.maxRollbackMinutes !== 'number' || rollbackPlan.maxRollbackMinutes <= 0) {
    blockers.push({ code: 'ROLLBACK_PLAN_INCOMPLETE' });
  }
  if (!isPlainObject(ownerApproval) || ownerApproval.approved !== true
      || typeof ownerApproval.approverId !== 'string' || !ownerApproval.approverId.trim()
      || ownerApproval.commitSha !== candidateCommitSha || ownerApproval.treeSha !== candidateTreeSha) {
    blockers.push({ code: 'MISSING_OWNER_RELEASE_APPROVAL' });
  }

  return Object.freeze({
    schemaVersion: '1.0.0',
    verdict: blockers.length === 0 ? 'AUTHORIZED' : 'BLOCKED',
    candidateCommitSha,
    candidateTreeSha,
    releaseEvidenceSha256: digestReleaseEvidence({ ownerApproval, stagingSmoke, productionConfig, rollbackPlan }),
    blockers: Object.freeze(blockers),
  });
}
