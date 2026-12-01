import {
  digestCiMatrixInput,
  digestReleaseEvidence,
  verifyAuthenticatedEvidenceCertificate,
} from './evidence-certificate.mjs';
import { evaluateOrderedCiMatrix } from './ci-verification-matrix.mjs';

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

// Single shared authenticated release authorization verifier consumed by
// Autopilot RELEASE, COMPLETE, and both publication workflows.
export function verifyAuthenticatedReleaseAuthorization({
  evidence,
  authority,
  expectedCommitSha,
  expectedTreeSha,
  expectedRepository = null,
  expectedContractId = null,
  expectedRunId = null,
  acceptanceStateOverride = null,
  requireCiMatrixBinding = false,
} = {}) {
  if (!isPlainObject(evidence)) {
    throw new ReleaseGateError('Release authorization evidence object is required');
  }
  if (!evidence.signedCertificate || !authority) {
    throw new ReleaseGateError('Authenticated Ed25519 signedCertificate and pinned authority are mandatory for release authorization');
  }
  verifyAuthenticatedEvidenceCertificate({
    signedCertificate: evidence.signedCertificate,
    authority,
    expectedCommitSha,
    expectedTreeSha,
  });

  const signedCert = evidence.signedCertificate.certificate;
  if (expectedRepository && signedCert.repository !== expectedRepository) {
    throw new ReleaseGateError('Signed evidence certificate repository mismatch');
  }
  if (expectedContractId && signedCert.contractId !== expectedContractId) {
    throw new ReleaseGateError('Signed evidence certificate contractId mismatch');
  }
  if (expectedRunId && signedCert.runId !== expectedRunId) {
    throw new ReleaseGateError('Signed evidence certificate runId mismatch');
  }
  if (signedCert.acceptanceState !== 'ACCEPTED' || signedCert.ciPassed !== true
      || signedCert.releaseVerdict !== 'AUTHORIZED' || (signedCert.blockers?.length ?? 0) > 0) {
    throw new ReleaseGateError('Signed evidence certificate does not authorize release (acceptanceState/ciPassed/releaseVerdict/blockers)');
  }
  const effectiveAcceptance = acceptanceStateOverride ?? evidence.acceptanceState;
  if (effectiveAcceptance !== signedCert.acceptanceState) {
    throw new ReleaseGateError('Release evidence acceptanceState contradicts signed certificate');
  }
  const actualReleaseEvidenceSha256 = digestReleaseEvidence({
    ownerApproval: evidence.ownerApproval ?? null,
    stagingSmoke: evidence.stagingSmoke ?? null,
    productionConfig: evidence.productionConfig ?? null,
    rollbackPlan: evidence.rollbackPlan ?? null,
  });
  if (!signedCert.releaseEvidenceSha256 || signedCert.releaseEvidenceSha256 !== actualReleaseEvidenceSha256) {
    throw new ReleaseGateError('Release evidence (ownerApproval/stagingSmoke/productionConfig/rollbackPlan) is not cryptographically bound to signed certificate');
  }
  if (!evidence.ciMatrixInput) {
    throw new ReleaseGateError('Authoritative ciMatrixInput is mandatory for release authorization');
  }
  if (signedCert.ciMatrixInputSha256 || requireCiMatrixBinding) {
    const actualCiSha = digestCiMatrixInput(evidence.ciMatrixInput);
    if (!signedCert.ciMatrixInputSha256 || signedCert.ciMatrixInputSha256 !== actualCiSha) {
      throw new ReleaseGateError('CI matrix input is not cryptographically bound to signed certificate');
    }
  }
  const ciMatrix = evaluateOrderedCiMatrix({
    ...evidence.ciMatrixInput,
    expectedCommitSha,
    expectedTreeSha,
  });
  const gate = evaluateReleaseGate({
    candidateCommitSha: expectedCommitSha,
    candidateTreeSha: expectedTreeSha,
    acceptanceState: effectiveAcceptance,
    ciMatrix,
    stagingSmoke: evidence.stagingSmoke,
    productionConfig: evidence.productionConfig,
    rollbackPlan: evidence.rollbackPlan,
    ownerApproval: evidence.ownerApproval,
  });
  if (gate.verdict !== 'AUTHORIZED') {
    const codes = gate.blockers.map((b) => b.code).join(', ');
    throw new ReleaseGateError(`Release authorization BLOCKED: ${codes}`);
  }
  return gate;
}
