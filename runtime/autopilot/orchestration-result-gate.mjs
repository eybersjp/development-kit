import { loadDevelopmentContract } from '../orchestration/development-contract.mjs';
import { loadCurrentRunState } from '../orchestration/orchestration-run.mjs';
import { contractEvaluationFingerprint, loadRunEvaluation } from '../orchestration/evidence-store.mjs';
import { decideAcceptance } from '../orchestration/acceptance-engine.mjs';
import { verifyAuthenticatedReleaseAuthorization } from '../orchestration/release-gate.mjs';
import { resolveAssuranceContext } from '../orchestration/assurance-context.mjs';
import { loadConfigurationRegistry, evaluateConfigurationReadiness } from '../orchestration/configuration-readiness.mjs';

export class AutopilotOrchestrationGateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AutopilotOrchestrationGateError';
  }
}

function object(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requiredString(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new AutopilotOrchestrationGateError(`${label} is required`);
  return value.trim();
}

const protectedStages = new Set(['VERIFY', 'REVIEW', 'RELEASE', 'COMPLETE']);

export function isReleaseApplicable(contract) {
  return contract?.approvalPolicy?.releaseApplicability !== 'non-release';
}

function persistedDecision(state, binding, rootDir, options = {}) {
  const { activeContractId, activeRunId, sourceFingerprint } = binding;
  const contract = loadDevelopmentContract(activeContractId, rootDir);
  const run = loadCurrentRunState(activeContractId, activeRunId, rootDir);
  if (!contract || !run || contract.contractId !== activeContractId ||
      run.contractId !== activeContractId || run.runId !== activeRunId ||
      run.taskId !== contract.taskId || contract.sourceFingerprint !== sourceFingerprint ||
      run.sourceFingerprint !== sourceFingerprint ||
      (state.projectId && state.projectId !== contract.projectId)) {
    throw new AutopilotOrchestrationGateError('Persisted contract and active run binding is missing or mismatched');
  }
  const input = loadRunEvaluation(activeContractId, activeRunId, run.stateRevision, rootDir);
  if (!input || input.contractFingerprint !== contractEvaluationFingerprint(contract) ||
      !input.verification || input.verification.runId !== activeRunId) {
    throw new AutopilotOrchestrationGateError('Persisted evaluation evidence is missing or mismatched');
  }
  // Fail closed on unreadable or malformed configuration authority; the
  // acceptance engine's optional-registry fallback is not sufficient here.
  const registry = loadConfigurationRegistry(rootDir);
  if (!Array.isArray(registry.requirements)) {
    throw new AutopilotOrchestrationGateError('Persisted configuration registry is invalid');
  }
  for (const dependency of contract.configurationDependencies ?? []) {
    if (dependency.required === false) continue;
    const registered = registry.requirements.filter(item => item?.id === dependency.id);
    if (registered.length !== 1 || registered[0].name !== dependency.name ||
        (dependency.kind && registered[0].kind !== dependency.kind) ||
        (dependency.requiredBy && registered[0].requiredBy !== dependency.requiredBy) ||
        registered[0].required === false) {
      throw new AutopilotOrchestrationGateError('Missing or mismatched required configuration dependency: ' + dependency.id);
    }
  }
  const configurationReadiness = evaluateConfigurationReadiness({
    rootDir, requirements: registry.requirements,
    activeContractId, activeRunId,
  });
  if (['BLOCKED', 'WAITING_FOR_USER'].includes(configurationReadiness.state)) {
    throw new AutopilotOrchestrationGateError(state.currentStage + ' stage cannot complete while configuration readiness gate is ' + configurationReadiness.state);
  }
  const assuranceCtx = resolveAssuranceContext({
    rootDir,
    requireClean: options.requireClean === true,
    explicit: {
      executionTrustPolicy: options.executionTrustPolicy ?? null,
      expectedGitState: options.expectedGitState ?? null,
      releaseAuthorization: options.releaseAuthorization ?? options.releaseGateInput ?? null,
      policyGuardBaseRef: options.policyGuardBaseRef ?? null,
    },
  });
  const decision = decideAcceptance({
    contract, verification: input.verification, reviews: input.reviews,
    controlManifests: input.controlManifests, approvals: input.approvals,
    architectureDrift: input.architectureDrift, configurationReadiness,
    executionReceipts: input.executionReceipts ?? [],
    executionTrustPolicy: assuranceCtx.executionTrustPolicy,
    expectedGitState: assuranceCtx.expectedGitState,
    policyGuardBaseRef: assuranceCtx.policyGuardBaseRef,
    enforceAssurance: Boolean(assuranceCtx.executionTrustPolicy || contract.approvalPolicy?.requireAuthenticatedExecution === true || contract.approvalPolicy?.assuranceVersion === 1),
    rootDir,
  });
  if (decision.verificationVerdict !== 'PASS' || decision.blockers.length ||
      decision.state !== run.acceptanceState || run.verificationVerdict !== 'PASS' ||
      run.state !== (decision.state === 'ACCEPTED' ? 'ACCEPTED' : 'PAUSED')) {
    throw new AutopilotOrchestrationGateError('Persisted verification or acceptance is not valid for the active run');
  }
  // Never silently lose additional run-selected gates.
  for (const key of ['verification', 'reviewers', 'controlDomains', 'humanApprovals']) {
    if (!(run.requiredGates[key] ?? []).every(item => decision.requiredGates[key]?.includes(item))) {
      throw new AutopilotOrchestrationGateError('Persisted run requires additional gates not covered by acceptance');
    }
  }
  // Review and human approval may follow VERIFY; missing verification evidence may not.
  if (state.currentStage === 'VERIFY' && decision.pending.some(item =>
      ['MISSING_VERIFICATION', 'VERIFICATION_INCOMPLETE', 'REQUIRED_EXTENSION_UNVERIFIED',
        'MISSING_REQUIRED_VERIFICATION', 'CONFIGURATION_VERIFICATION_DEFERRED'].includes(item.code))) {
    throw new AutopilotOrchestrationGateError('VERIFY stage cannot complete with outstanding required verification');
  }
  if (state.currentStage !== 'VERIFY' && decision.state !== 'ACCEPTED') {
    throw new AutopilotOrchestrationGateError(state.currentStage + ' stage cannot complete without recomputed acceptance');
  }
  const releaseApplicable = isReleaseApplicable(contract);
  if ((state.currentStage === 'RELEASE' || state.currentStage === 'COMPLETE') && releaseApplicable) {
    if (state.currentStage === 'COMPLETE') {
      const completed = Array.isArray(state.completedStages) ? state.completedStages : [];
      if (!completed.includes('RELEASE')) {
        throw new AutopilotOrchestrationGateError('COMPLETE stage cannot bypass RELEASE for release-bound workflows');
      }
    }
    if (!assuranceCtx.releaseAuthorization) {
      throw new AutopilotOrchestrationGateError(state.currentStage + ' stage cannot complete without independently recomputed release authorization');
    }
    const relAuth = assuranceCtx.releaseAuthorization;
    if (!relAuth.signedCertificate || !assuranceCtx.executionTrustPolicy) {
      throw new AutopilotOrchestrationGateError(state.currentStage + ' stage requires cryptographically signed and authenticated release authorization');
    }
    const authority = assuranceCtx.executionTrustPolicy.authorities?.get(relAuth.signedCertificate.authorityId) ?? null;
    try {
      verifyAuthenticatedReleaseAuthorization({
        evidence: relAuth,
        authority,
        expectedCommitSha: assuranceCtx.expectedGitState?.commitSha ?? null,
        expectedTreeSha: assuranceCtx.expectedGitState?.treeSha ?? null,
        expectedContractId: activeContractId,
        expectedRunId: activeRunId,
        acceptanceStateOverride: decision.state,
        requireCiMatrixBinding: true,
      });
    } catch (err) {
      throw new AutopilotOrchestrationGateError(state.currentStage + ' stage blocked: ' + err.message);
    }
  }
  return { contract, run, decision, configurationReadiness };
}

export function enforceAutopilotOrchestrationGate(state, result, rootDir = process.cwd(), options = {}) {
  if (!state || !result) throw new AutopilotOrchestrationGateError('Autopilot state and result are required');
  const protectedCompletion = result.status === 'completed' && protectedStages.has(state.currentStage);
  const orchestration = result.orchestration;
  if (orchestration === undefined || orchestration === null) {
    if (state.orchestration?.activeContractId) {
      throw new AutopilotOrchestrationGateError('Contract-aware Autopilot state cannot omit orchestration evidence or downgrade to legacy mode');
    }
    if (protectedCompletion) throw new AutopilotOrchestrationGateError('Protected stage requires a Development Contract and persisted evaluation; legacy migration required');
    return { legacy: true, enforced: false };
  }
  if (!object(orchestration)) throw new AutopilotOrchestrationGateError('result.orchestration must be an object');

  const activeContractId = requiredString(orchestration.activeContractId, 'orchestration.activeContractId');
  const activeRunId = requiredString(orchestration.activeRunId, 'orchestration.activeRunId');
  const sourceFingerprint = requiredString(orchestration.sourceFingerprint, 'orchestration.sourceFingerprint');
  if (!/^sha256:[a-f0-9]{64}$/.test(sourceFingerprint)) throw new AutopilotOrchestrationGateError('orchestration.sourceFingerprint is invalid');

  if (state.orchestration?.activeContractId && state.orchestration.activeContractId !== activeContractId) {
    throw new AutopilotOrchestrationGateError('Active Development Contract changed without an explicit lifecycle transition');
  }
  if (state.orchestration?.activeRunId && state.orchestration.activeRunId !== activeRunId) {
    throw new AutopilotOrchestrationGateError('Active orchestration run changed without an explicit lifecycle transition');
  }
  if (state.orchestration?.sourceFingerprint && state.orchestration.sourceFingerprint !== sourceFingerprint) {
    throw new AutopilotOrchestrationGateError('Development Contract source fingerprint changed during active orchestration');
  }

  const configurationReadiness = object(orchestration.configurationReadiness)
    ? {
        gateState: orchestration.configurationReadiness.gateState ?? 'NOT_APPLICABLE',
        blockingRequirements: Array.isArray(orchestration.configurationReadiness.blockingRequirements)
          ? [...orchestration.configurationReadiness.blockingRequirements]
          : [],
        deferredRequirements: Array.isArray(orchestration.configurationReadiness.deferredRequirements)
          ? [...orchestration.configurationReadiness.deferredRequirements]
          : [],
        totalRequirements: Number.isInteger(orchestration.configurationReadiness.totalRequirements)
          ? orchestration.configurationReadiness.totalRequirements
          : 0,
        missingRequirements: Number.isInteger(orchestration.configurationReadiness.missingRequirements)
          ? orchestration.configurationReadiness.missingRequirements
          : 0
      }
    : state.orchestration?.configurationReadiness ?? null;

  if (result.status === 'completed' && configurationReadiness) {
    if (configurationReadiness.gateState === 'BLOCKED' || configurationReadiness.gateState === 'WAITING_FOR_USER') {
      if (state.currentStage === 'VERIFY' || state.currentStage === 'REVIEW' || state.currentStage === 'COMPLETE') {
        throw new AutopilotOrchestrationGateError(`${state.currentStage} stage cannot complete while configuration readiness gate is ${configurationReadiness.gateState}`);
      }
    }
  }

  if (protectedCompletion && state.assuranceVersion !== 1 && state.schemaVersion) {
    throw new AutopilotOrchestrationGateError('Explicit legacy assurance migration required before protected stage completion');
  }
  const authoritative = protectedCompletion
    ? persistedDecision(state, { activeContractId, activeRunId, sourceFingerprint }, rootDir, options)
    : null;

  state.orchestration = {
    activeContractId,
    activeRunId,
    sourceFingerprint,
    riskLevel: authoritative?.contract.risk.level ?? state.orchestration?.riskLevel ?? null,
    correctionAttempt: authoritative?.run.correctionAttempt ?? state.orchestration?.correctionAttempt ?? 0,
    verificationVerdict: authoritative?.decision.verificationVerdict ?? null,
    acceptanceState: authoritative?.decision.state ?? 'PENDING',
    requiredGates: authoritative ? [...new Set([...authoritative.decision.requiredGates.verification, ...authoritative.decision.requiredGates.reviewers, ...authoritative.decision.requiredGates.controlDomains, ...authoritative.decision.requiredGates.humanApprovals])] : [],
    completedGates: authoritative?.decision.state === 'ACCEPTED' ? [...new Set([...authoritative.decision.requiredGates.verification, ...authoritative.decision.requiredGates.reviewers, ...authoritative.decision.requiredGates.controlDomains, ...authoritative.decision.requiredGates.humanApprovals])] : [],
    configurationReadiness: authoritative ? {
      gateState: authoritative.configurationReadiness.state,
      blockingRequirements: authoritative.configurationReadiness.blockingRequirements,
      deferredRequirements: authoritative.configurationReadiness.deferredRequirements,
      totalRequirements: authoritative.configurationReadiness.counts.total,
      missingRequirements: authoritative.configurationReadiness.counts.missing,
    } : configurationReadiness
  };
  return { legacy: false, enforced: true, orchestration: state.orchestration };
}
