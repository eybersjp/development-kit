/**
 * Development Kit Autopilot ? 9-Stage Transition State Machine
 *
 * Governs the lifecycle stages:
 * UNDERSTAND -> DEFINE -> DESIGN -> PLAN -> IMPLEMENT -> VERIFY -> REVIEW -> SIMPLIFY -> COMPLETE
 */

import crypto from 'node:crypto';
import { enforceAutopilotOrchestrationGate } from './orchestration-result-gate.mjs';
import { loadDevelopmentContract, checkContractStaleness } from '../orchestration/development-contract.mjs';
import { loadCurrentRunState, loadRunManifest } from '../orchestration/orchestration-run.mjs';
import { validateWorkflowState } from './validators.mjs';
import { getProjectIdentity } from './project-identity.mjs';
import { generateSecurityToken, verifyTokenHash } from './security-tokens.mjs';

export const CANONICAL_STAGES = [
  'UNDERSTAND',
  'DEFINE',
  'DESIGN',
  'PLAN',
  'IMPLEMENT',
  'VERIFY',
  'REVIEW',
  'SIMPLIFY',
  'RELEASE',
  'COMPLETE'
];

export const STAGE_COMMAND_MAP = {
  UNDERSTAND: { command: '/dk-idea', agent: 'product-discovery-agent' },
  DEFINE: { command: '/dk-spec', agent: 'specification-agent' },
  DESIGN: { command: '/dk-design', agent: 'solution-architect-agent' },
  PLAN: { command: '/dk-tasks', agent: 'task-planner-agent' },
  IMPLEMENT: { command: '/dk-build', agent: 'implementation-agent' },
  VERIFY: { command: '/dk-test', agent: 'test-engineer' },
  REVIEW: { command: '/dk-review', agent: 'code-reviewer' },
  SIMPLIFY: { command: '/dk-simplify', agent: 'simplicity-reviewer' },
  RELEASE: { command: '/dk-ship', agent: 'development-conductor' },
  COMPLETE: { command: '/dk-ship', agent: 'development-conductor' }
};

export function createInitialState(options = {}, rootDir = process.cwd()) {
  const identity = getProjectIdentity(rootDir);
  const workflowId = `wf_${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  return {
    schemaVersion: '1.0.0',
    assuranceVersion: 1,
    workflowId,
    projectId: identity.projectId,
    workspaceId: identity.workspaceId,
    workflowMode: options.mode || 'autopilot',
    autonomyLevel: options.autonomy || 'guided-autopilot',
    workflowStatus: 'executing',
    currentStage: 'UNDERSTAND',
    completedStages: [],
    skippedStages: [],
    blockedStages: [],
    activeAction: null,
    pendingApproval: null,
    pendingConfirmation: null,
    activeDecisionMenu: null,
    stateRevision: 1,
    createdAt: now,
    updatedAt: now,
    frameworkVersion: '0.13.0'
  };
}

// Explicit migration never grants acceptance. Old snapshots remain on disk.
export function migrateAssuranceState(state, { workflowId, stateRevision, contractId, runId } = {}, rootDir = process.cwd()) {
  validateWorkflowState(state);
  if (state.assuranceVersion !== undefined) throw new Error('Workflow already uses assurance or has unsupported assurance version');
  if (workflowId !== state.workflowId || stateRevision !== state.stateRevision) throw new Error('Migration workflow or revision mismatch');
  if (!['executing', 'paused', 'recovering', 'completed'].includes(state.workflowStatus) ||
      state.pendingApproval || state.pendingConfirmation || state.activeDecisionMenu) {
    throw new Error('Resolve pending decisions or workflow status before assurance migration');
  }
  if (state.activeAction?.status === 'in_progress' && Date.parse(state.activeAction.leaseExpiresAt) > Date.now()) {
    throw new Error('Resolve the active action before assurance migration');
  }
  const stageIndex = CANONICAL_STAGES.indexOf(state.currentStage);
  if (stageIndex < 0 || !Number.isSafeInteger(state.stateRevision)) throw new Error('Invalid legacy workflow stage or revision');
  const contract = loadDevelopmentContract(contractId, rootDir);
  const run = loadCurrentRunState(contractId, runId, rootDir);
  const manifest = loadRunManifest(contractId, runId, rootDir);
  if (!contract || !run || !manifest || contract.contractId !== contractId ||
      contract.projectId !== state.projectId || run.contractId !== contractId || run.runId !== runId ||
      manifest.contractId !== contractId || manifest.runId !== runId ||
      manifest.taskId !== contract.taskId || manifest.sourceFingerprint !== contract.sourceFingerprint ||
      run.taskId !== contract.taskId || run.sourceFingerprint !== contract.sourceFingerprint ||
      checkContractStaleness(contract, rootDir).stale) throw new Error('Migration requires matching current persisted contract and run');
  if (state.orchestration?.activeContractId && state.orchestration.activeContractId !== contractId) {
    throw new Error('Migration cannot silently replace the active Development Contract');
  }
  if (state.orchestration?.activeRunId === runId || run.stateRevision !== 1 || manifest.stateRevision !== 1 ||
      run.state !== 'READY' || manifest.state !== 'READY' || run.acceptanceState !== 'PENDING' ||
      run.verificationVerdict !== null || run.completedGates.length !== 0 || run.correctionAttempt !== 0) {
    throw new Error('Migration requires a fresh unverified run; previous acceptance cannot be reused');
  }
  const next = structuredClone(state);
  const verifyIndex = CANONICAL_STAGES.indexOf('VERIFY');
  const invalidated = CANONICAL_STAGES.slice(verifyIndex);
  next.assuranceVersion = 1;
  next.assuranceMigration = {
    fromRevision: state.stateRevision, previousStage: state.currentStage,
    previousWorkflowStatus: state.workflowStatus,
    invalidatedCompletedStages: state.completedStages.filter(stage => invalidated.includes(stage)),
    previousRunId: state.orchestration?.activeRunId ?? null,
    migratedAt: new Date().toISOString(),
  };
  next.completedStages = state.completedStages.filter(stage => !invalidated.includes(stage));
  next.skippedStages = state.skippedStages.filter(stage => !invalidated.includes(stage));
  // Retain blocked stages rather than treating migration as a resolution.
  next.currentStage = CANONICAL_STAGES[Math.min(stageIndex, verifyIndex)];
  next.workflowStatus = state.workflowStatus === 'completed' ? 'recovering' : state.workflowStatus;
  next.activeAction = null;
  next.orchestration = {
    activeContractId: contractId, activeRunId: runId, sourceFingerprint: contract.sourceFingerprint,
    riskLevel: contract.risk.level, correctionAttempt: 0, verificationVerdict: null,
    acceptanceState: 'PENDING', requiredGates: [], completedGates: [], configurationReadiness: null,
  };
  next.stateRevision += 1;
  next.updatedAt = next.assuranceMigration.migratedAt;
  validateWorkflowState(next);
  return next;
}

export function pauseWorkflow(state) {
  if (!state) throw new Error('No state provided');
  if (state.workflowStatus === 'paused') throw new Error('Workflow is already paused');
  if (state.workflowStatus !== 'executing') throw new Error(`Cannot pause workflow in ${state.workflowStatus} status`);

  state.workflowStatus = 'paused';
  state.updatedAt = new Date().toISOString();
  return state;
}

export function resumeWorkflow(state) {
  if (!state) throw new Error('No state provided');
  if (state.workflowStatus === 'executing') throw new Error('Workflow is already executing');
  if (state.workflowStatus !== 'paused' && state.workflowStatus !== 'recovering') throw new Error(`Cannot resume workflow in ${state.workflowStatus} status`);

  state.workflowStatus = 'executing';
  state.updatedAt = new Date().toISOString();
  return state;
}

export function requestApprovalState(state, gateId = 'gate_scope_acceptance') {
  if (!state) throw new Error('No state provided');

  const { plaintextToken, tokenHash } = generateSecurityToken();
  const approvalId = `app_${crypto.randomUUID()}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

  state.workflowStatus = 'awaiting_approval';
  state.pendingApproval = {
    approvalId,
    gateId,
    actionId: state.activeAction?.actionId || 'none',
    workflowId: state.workflowId,
    stateRevision: state.stateRevision,
    tokenHash,
    consumed: false,
    requestedAt: now.toISOString(),
    expiresAt
  };

  state.updatedAt = now.toISOString();
  return { approvalId, token: plaintextToken };
}

export function approveState(state, approvalId, inputToken) {
  if (!state || !state.pendingApproval) {
    throw new Error('No pending approval found');
  }

  const approval = state.pendingApproval;
  if (approval.approvalId !== approvalId) {
    throw new Error(`Approval ID mismatch: expected ${approval.approvalId}, got ${approvalId}`);
  }

  if (approval.consumed) {
    throw new Error('Approval token has already been consumed');
  }

  if (Date.now() > Date.parse(approval.expiresAt)) {
    throw new Error('Approval token has expired');
  }

  if (!verifyTokenHash(inputToken, approval.tokenHash)) {
    throw new Error('Invalid approval token');
  }

  approval.consumed = true;
  state.pendingApproval = null;
  state.workflowStatus = 'executing';
  state.stateRevision += 1;
  state.updatedAt = new Date().toISOString();
  return state;
}

export function rejectState(state, approvalId, inputToken) {
  if (!state || !state.pendingApproval) {
    throw new Error('No pending approval found');
  }

  const approval = state.pendingApproval;
  if (approval.approvalId !== approvalId) {
    throw new Error(`Approval ID mismatch: expected ${approval.approvalId}, got ${approvalId}`);
  }

  if (approval.consumed) {
    throw new Error('Approval token has already been consumed');
  }

  if (Date.now() > Date.parse(approval.expiresAt)) {
    throw new Error('Approval token has expired');
  }

  if (!verifyTokenHash(inputToken, approval.tokenHash)) {
    throw new Error('Invalid approval token');
  }

  approval.consumed = true;
  state.pendingApproval = null;
  state.workflowStatus = 'recovering';
  state.stateRevision += 1;
  state.updatedAt = new Date().toISOString();
  return state;
}

export function requestCancelState(state) {
  if (!state) throw new Error('No state provided');

  const { plaintextToken, tokenHash } = generateSecurityToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

  state.pendingConfirmation = {
    operation: 'cancellation',
    tokenHash,
    consumed: false,
    requestedAt: now.toISOString(),
    expiresAt
  };

  state.updatedAt = now.toISOString();
  return { confirmationToken: plaintextToken };
}

export function confirmCancelState(state, confirmationToken) {
  if (!state || !state.pendingConfirmation) {
    throw new Error('No pending cancellation confirmation found');
  }

  const confirmation = state.pendingConfirmation;
  if (confirmation.consumed) {
    throw new Error('Cancellation confirmation token has already been consumed');
  }

  if (Date.now() > Date.parse(confirmation.expiresAt)) {
    throw new Error('Cancellation confirmation token has expired');
  }

  if (!verifyTokenHash(confirmationToken, confirmation.tokenHash)) {
    throw new Error('Invalid cancellation confirmation token');
  }

  confirmation.consumed = true;
  state.pendingConfirmation = null;
  state.workflowStatus = 'cancelled';
  state.stateRevision += 1;
  state.updatedAt = new Date().toISOString();
  return state;
}

export function setPendingDecisionMenu(state, menu) {
  if (!state) throw new Error('No state provided');
  if (!menu || !menu.decisionId) throw new Error('Invalid decision menu');

  state.workflowStatus = 'paused';
  state.activeDecisionMenu = {
    decisionId: menu.decisionId,
    decisionType: menu.decisionType,
    status: menu.status || 'PENDING',
    recommendedOption: menu.recommendedOption,
    optionsCount: Array.isArray(menu.options) ? menu.options.length : 0,
    sourceFingerprint: menu.sourceFingerprint,
    requestedAt: new Date().toISOString()
  };
  state.stateRevision += 1;
  state.updatedAt = new Date().toISOString();
  return state;
}

export function resolvePendingDecisionMenu(state, resolvedMenu) {
  if (!state) throw new Error('No state provided');
  if (!state.activeDecisionMenu) {
    throw new Error('No active decision menu found on state');
  }
  if (state.activeDecisionMenu.decisionId !== resolvedMenu?.decisionId) {
    throw new Error(`Decision ID mismatch: expected ${state.activeDecisionMenu.decisionId}, got ${resolvedMenu?.decisionId}`);
  }

  state.activeDecisionMenu = null;
  state.workflowStatus = 'executing';
  state.stateRevision += 1;
  state.updatedAt = new Date().toISOString();
  return state;
}

export function renewActionLease(state, actionId, extensionMs = 30 * 60 * 1000) {
  if (!state.activeAction || state.activeAction.actionId !== actionId) {
    throw new Error(`Action ${actionId} is not active`);
  }

  const now = Date.now();
  const issuedAt = Date.parse(state.activeAction.issuedAt);
  const maxLeaseDuration = 2 * 60 * 60 * 1000; // 2 hours hard limit

  if (now - issuedAt > maxLeaseDuration) {
    throw new Error(`Maximum lease duration (2 hours) reached for action ${actionId}`);
  }

  const currentExpires = Date.parse(state.activeAction.leaseExpiresAt);
  if (now > currentExpires) {
    state.activeAction.status = 'lease_expired';
    throw new Error(`Lease for action ${actionId} has already expired`);
  }

  const newExpires = Math.min(currentExpires + extensionMs, issuedAt + maxLeaseDuration);
  state.activeAction.leaseExpiresAt = new Date(newExpires).toISOString();
  state.updatedAt = new Date().toISOString();
  return state;
}

export function checkLeaseExpiry(state) {
  if (state && state.activeAction && state.activeAction.status !== 'lease_expired') {
    const expiresAt = Date.parse(state.activeAction.leaseExpiresAt);
    if (Date.now() > expiresAt) {
      state.activeAction.status = 'lease_expired';
      state.updatedAt = new Date().toISOString();
    }
  }
  return state;
}

export function calculateNextAction(state) {
  if (!state || state.workflowStatus !== 'executing') {
    return {
      type: 'workflow_status',
      status: state ? state.workflowStatus : 'absent'
    };
  }

  checkLeaseExpiry(state);

  if (state.activeAction) {
    return state.activeAction;
  }

  const stage = state.currentStage;
  const config = STAGE_COMMAND_MAP[stage] || { command: '/dk-idea', agent: 'development-conductor' };
  const actionId = `act_${stage.toLowerCase()}_${Date.now()}`;

  const nextAction = {
    workflowId: state.workflowId,
    stateRevision: state.stateRevision,
    actionId,
    actionType: 'invoke_command',
    stage,
    command: config.command,
    responsibleAgent: config.agent,
    status: 'issued',
    issuedAt: new Date().toISOString(),
    leaseExpiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString()
  };

  return nextAction;
}

export function beginActionState(state, actionId) {
  if (state.workflowStatus === 'paused') {
    throw new Error('Workflow is paused');
  }

  checkLeaseExpiry(state);

  if (!state.activeAction || state.activeAction.actionId !== actionId) {
    throw new Error(`Action ${actionId} is not active or matched`);
  }

  if (state.activeAction.status === 'lease_expired') {
    throw new Error(`Lease for action ${actionId} has expired`);
  }

  state.activeAction.status = 'in_progress';
  state.updatedAt = new Date().toISOString();
  return state;
}

export function recordResultState(state, result, rootDir = process.cwd(), runtimeContext = {}) {
  if (state.workflowStatus === 'paused') {
    throw new Error('Workflow is paused');
  }

  if (state.workflowId !== result.workflowId) throw new Error('Workflow ID mismatch');

  if (state.stateRevision !== result.stateRevision) {
    throw new Error(`State revision mismatch: expected ${state.stateRevision}, got ${result.stateRevision}`);
  }

  if (!state.activeAction || state.activeAction.actionId !== result.actionId) {
    throw new Error(`Action ID mismatch or no active action: expected ${state.activeAction?.actionId}, got ${result.actionId}`);
  }

  checkLeaseExpiry(state);

  if (state.activeAction.status === 'lease_expired') {
    result.status = 'manual_review';
    state.workflowStatus = 'recovering';
    state.activeAction.status = 'manual_review';
    state.activeAction.reviewReason = 'Late result submitted after action lease expiry';
    state.stateRevision += 1;
    state.updatedAt = new Date().toISOString();
    return state;
  }

  enforceAutopilotOrchestrationGate(state, result, rootDir, runtimeContext);

  if (result.status === 'completed') {
    state.completedStages.push(state.currentStage);
    const currentIndex = CANONICAL_STAGES.indexOf(state.currentStage);
    if (currentIndex >= 0 && currentIndex < CANONICAL_STAGES.length - 1) {
      state.currentStage = CANONICAL_STAGES[currentIndex + 1];
    } else if (currentIndex === CANONICAL_STAGES.length - 1) {
      state.workflowStatus = 'completed';
    }
  } else if (result.status === 'manual_review') {
    state.workflowStatus = 'recovering';
  }

  state.activeAction = null;
  state.stateRevision += 1;
  state.updatedAt = new Date().toISOString();
  return state;
}
