import {
  ensureDevelopmentContract,
  loadDevelopmentContract,
  canonicalJson,
  persistDevelopmentContract,
  validateDevelopmentContract,
} from './development-contract.mjs';
import { bindAuthoritativeSources, createPolicyBoundDevelopmentContract } from './contract-policy.mjs';
import { buildContextPackage } from './context-package.mjs';
import {
  createOrchestrationRun,
  loadCurrentRunState,
  persistFinalRunState,
  persistRunManifest,
  persistRunStateRevision,
  updateRun,
} from './orchestration-run.mjs';
import { decideAcceptance } from './acceptance-engine.mjs';
import { resolveAssuranceContext } from './assurance-context.mjs';
import { persistRunEvaluation } from './evidence-store.mjs';
import { decideCorrection } from './correction-engine.mjs';

export function prepareTaskRun({
  rootDir = process.cwd(),
  projectId,
  task,
  authoritativeSources,
  contractId,
  runId,
  capabilities,
  impacts = {},
  createdAt,
} = {}) {
  const desiredContractId = contractId ?? `INC-${task?.id}`;
  const boundSources = bindAuthoritativeSources({ rootDir, task, authoritativeSources });
  let contract;
  try {
    contract = ensureDevelopmentContract({
      rootDir,
      projectId,
      task,
      authoritativeSources: boundSources,
      contractId: desiredContractId,
      createdAt,
    }).contract;
  } catch (error) {
    if (error?.name !== 'ContractValidationError') throw error;
    contract = createPolicyBoundDevelopmentContract({
      rootDir,
      projectId,
      task,
      authoritativeSources: boundSources,
      contractId: desiredContractId,
      createdAt,
    });
    persistDevelopmentContract(contract, rootDir);
  }

  validateDevelopmentContract(contract);
  const run = createOrchestrationRun({ contract, runId, capabilities, impacts, createdAt });
  persistRunManifest(run, rootDir);
  persistRunStateRevision(run, rootDir);
  return { contract, run };
}

export function createRoleContext({ contract, role, rootDir = process.cwd(), repositoryState, implementationReport, capabilities, executionCapsule = null } = {}) {
  return buildContextPackage({
    contract,
    role,
    rootDir,
    repositoryState,
    implementationReport,
    capabilities,
    executionCapsule,
    contextIsolation: role === 'implementation-agent' || role === 'implementer' ? 'fresh' : 'rehydrated',
  });
}

export function evaluateRun({
  run,
  contract,
  verification,
  reviews,
  controlManifests,
  approvals,
  architectureDrift,
  executionReceipts = [],
  executionTrustPolicy = null,
  expectedGitState = null,
  policyGuardBaseRef = null,
  requireClean = false,
  rootDir = process.cwd(),
} = {}) {
  if (run?.contractId !== contract?.contractId || run?.taskId !== contract?.taskId
      || run?.sourceFingerprint !== contract?.sourceFingerprint) {
    throw new Error('Orchestration run does not match Development Contract');
  }
  if (verification && verification.runId !== run.runId) {
    throw new Error('Verification run does not match active orchestration run');
  }
  const persistedContract = loadDevelopmentContract(contract.contractId, rootDir);
  if (persistedContract && canonicalJson(persistedContract) !== canonicalJson(contract)) {
    throw new Error('Evaluation contract differs from persisted Development Contract');
  }
  const currentRun = loadCurrentRunState(run.contractId, run.runId, rootDir);
  if (currentRun && canonicalJson(currentRun) !== canonicalJson(run)) {
    throw new Error('Evaluation run differs from persisted current run');
  }
  const assuranceCtx = resolveAssuranceContext({
    rootDir,
    requireClean,
    explicit: {
      executionTrustPolicy,
      expectedGitState,
      policyGuardBaseRef,
    },
  });
  const acceptance = decideAcceptance({
    contract,
    verification,
    reviews,
    controlManifests,
    approvals,
    architectureDrift,
    executionReceipts,
    executionTrustPolicy: assuranceCtx.executionTrustPolicy,
    expectedGitState: assuranceCtx.expectedGitState,
    policyGuardBaseRef: assuranceCtx.policyGuardBaseRef,
    enforceAssurance: Boolean(assuranceCtx.executionTrustPolicy || contract.approvalPolicy?.requireAuthenticatedExecution === true || contract.approvalPolicy?.assuranceVersion === 1),
    rootDir,
  });
  const updatedRun = updateRun(run, {
    verificationVerdict: verification?.verdict ?? null,
    acceptanceState: acceptance.state,
    state: acceptance.state === 'ACCEPTED' ? 'ACCEPTED' : acceptance.state === 'BLOCKED' ? 'BLOCKED' : 'PAUSED',
  });
  persistRunEvaluation({ run: updatedRun, contract, verification, reviews, controlManifests, approvals, architectureDrift, executionReceipts }, rootDir);
  persistRunStateRevision(updatedRun, rootDir);
  if (['ACCEPTED', 'BLOCKED'].includes(updatedRun.state)) persistFinalRunState(updatedRun, rootDir);
  return { acceptance, run: updatedRun };
}

export function planCorrection({ run, contract, verification, blockers = [], rootDir = process.cwd() } = {}) {
  const decision = decideCorrection({
    contract,
    verification,
    attempt: run.correctionAttempt,
    priorFailureSignatures: run.failureSignatures,
    blockers,
  });

  if (decision.action === 'NONE') return { decision, run };

  if (decision.action === 'PAUSE') {
    const pausedRun = updateRun(run, { state: 'PAUSED' });
    persistRunStateRevision(pausedRun, rootDir);
    return { decision, run: pausedRun };
  }

  const correctingRun = updateRun(run, {
    state: 'CORRECTING',
    correctionAttempt: decision.request.attempt,
    failureSignatures: [...run.failureSignatures, decision.failureSignature],
  });
  persistRunStateRevision(correctingRun, rootDir);
  return { decision, run: correctingRun };
}

export * from './development-contract.mjs';
export * from './contract-policy.mjs';
export * from './context-package.mjs';
export * from './verification-engine.mjs';
export * from './evidence-store.mjs';
export * from './review-result.mjs';
export * from './architecture-drift.mjs';
export * from './acceptance-engine.mjs';
export * from './correction-engine.mjs';
export * from './host-capabilities.mjs';
export * from './gate-selector.mjs';
export * from './orchestration-run.mjs';
export * from './execution-safety.mjs';
export * from './execution-broker.mjs';
export * from './execution-receipt.mjs';
export * from './execution-challenge-ledger.mjs';
export * from './github-ci-authority.mjs';
export * from './github-attestation-authority.mjs';
export * from './execution-authority.mjs';
export * from './definition-of-done.mjs';
export * from './policy-guard.mjs';
export * from './ci-verification-matrix.mjs';
export * from './release-gate.mjs';
export * from './evidence-certificate.mjs';
export * from './assurance-context.mjs';
export * from './reconciliation.mjs';
export * from './plan-validator.mjs';
export * from './authority-graph.mjs';
export * from './po-decisions.mjs';
export * from './idea-suggestions.mjs';
export * from './idea-discovery.mjs';
export * from './idea-design.mjs';
export * from './idea-artifact.mjs';
export * from './idea-consumptions.mjs';
export * from './idea-workflow.mjs';
export * from './decision-menu.mjs';
export * from './suggestion-promotion.mjs';
export * from './configuration-readiness.mjs';

export * from './cost-observatory.mjs';

export * from './workspace-targets.mjs';

export * from './context-cache.mjs';
export * from './execution-capsule.mjs';

// Optional v0.12 features on the accepted legacy state authority.
export * from './lifecycle-instance.mjs';
export * from './discovery-reentry.mjs';
export * from './gate-profiles.mjs';
export * from './verification-extension-sdk.mjs';
export * from './complexity-delta.mjs';
