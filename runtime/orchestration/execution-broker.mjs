import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {
  BLAST_RADIUS,
  DECISIONS,
  createExecutionEnvironment,
  evaluateCommandSafety,
  fingerprintCommand,
} from './execution-safety.mjs';
import { validateDevelopmentContract, loadDevelopmentContract, canonicalJson, checkContractStaleness } from './development-contract.mjs';
import { getRunDirectory, contractEvaluationFingerprint } from './evidence-store.mjs';
import { loadCurrentRunState } from './orchestration-run.mjs';
import { digestExecutionOutput } from './execution-receipt.mjs';

export const OPERATION_CLASSES = Object.freeze([
  'shell',
  'filesystem-mutation',
  'git-mutation',
  'docker',
  'database-mutation',
  'supabase-mutation',
  'package-publication',
  'deployment',
  'remote-mutation',
  'infrastructure-mutation',
  'recursive-deletion',
  'external-filesystem-mutation',
  'host-wide-cleanup',
  'read-only',
]);

export class ExecutionBrokerError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'ExecutionBrokerError';
    this.details = details;
  }
}

function object(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function string(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new ExecutionBrokerError(`${label} must be a non-empty string`);
  return value.trim();
}

function classifyOperation(command, environment = {}) {
  const normalized = typeof command === 'string' ? command.trim() : '';
  const tokens = normalized.split(/\s+/);
  const head = tokens[0]?.toLowerCase() ?? '';

  if (/\b(docker\s+system\s+prune|docker\s+rm\s+-f\s+\$\(docker\s+ps)\b/i.test(normalized)) {
    return 'host-wide-cleanup';
  }
  if (/^rm\s+-[a-z]*r[a-z]*\s+(\/|[A-Za-z]:\\)/i.test(normalized)
    || /^Remove-Item\s+.*-Recurse\s+.*([A-Za-z]:\\|\/)/i.test(normalized)) {
    return 'external-filesystem-mutation';
  }
  if (/\b(rm\s+-[a-z]*r|Remove-Item\s+.*-Recurse)\b/i.test(normalized)) {
    return 'recursive-deletion';
  }
  if (head === 'docker') return 'docker';
  if (head === 'git' && tokens.some((t) => ['reset', 'clean', 'push', 'commit', 'checkout', 'branch', 'tag', 'merge', 'rebase'].includes(t.toLowerCase()))) {
    return 'git-mutation';
  }
  if (/\b(supabase\s+db|supabase\s+migration|prisma\s+migrate|dbt\s+run)\b/i.test(normalized)) {
    return 'database-mutation';
  }
  if (/\b(npm\s+publish|yarn\s+publish|pnpm\s+publish)\b/i.test(normalized)) {
    return 'package-publication';
  }
  if (/\b(vercel|flyctl|wrangler\s+deploy|terraform\s+apply|pulumi\s+up|aws\s+s3|gcloud\s+app\s+deploy)\b/i.test(normalized)) {
    return 'deployment';
  }
  if (head === 'git' && tokens.includes('push')) {
    return 'remote-mutation';
  }
  return 'shell';
}

export class ExecutionBroker {
  constructor({
    contract,
    runId = null,
    rootDir = process.cwd(),
    capabilities = {},
    environment = {},
    approvals = [],
  } = {}) {
    validateDevelopmentContract(contract);
    this.contract = contract;
    this.runId = runId ? string(runId, 'runId') : null;
    this.rootDir = path.resolve(rootDir);
    this.capabilities = { ...capabilities };
    this.environment = createExecutionEnvironment({
      projectRoot: this.rootDir,
      ...environment,
    });
    this.approvals = Array.isArray(approvals) ? [...approvals] : [];
    this.executionLog = [];
  }

  evaluate({ command, operationClass = null, approval = null } = {}) {
    const rawCommand = string(command, 'command');
    const matchedApproval = approval ?? this.findApproval(rawCommand);
    const assessment = evaluateCommandSafety({
      command: rawCommand,
      contract: this.contract,
      environment: this.environment,
      approval: matchedApproval,
    });

    const determinedClass = operationClass ?? classifyOperation(rawCommand, this.environment);

    let mediationSupported = true;
    let mediationLimitation = null;

    if (this.capabilities.guaranteedMediation === false) {
      mediationSupported = false;
      mediationLimitation = 'Host environment does not support guaranteed execution interception';
    }

    const result = {
      schemaVersion: '1.0.0',
      command: rawCommand,
      commandFingerprint: fingerprintCommand(rawCommand),
      contractId: this.contract.contractId,
      runId: this.runId,
      operationClass: determinedClass,
      blastRadius: assessment.blastRadius,
      destructive: assessment.destructive,
      remoteMutation: assessment.remoteMutation,
      projectOwnershipProvable: assessment.projectOwnershipProvable,
      decision: assessment.decision,
      blockers: assessment.blockers,
      approvalsNeeded: assessment.approvalsNeeded,
      mediationSupported,
      mediationLimitation,
      timestamp: new Date().toISOString(),
    };

    return Object.freeze(result);
  }

  findApproval(command) {
    const targetFingerprint = fingerprintCommand(command);
    return this.approvals.find((app) => app.commandFingerprint === targetFingerprint) ?? null;
  }

  registerApproval(approval) {
    if (!object(approval) || typeof approval.commandFingerprint !== 'string') {
      throw new ExecutionBrokerError('Invalid approval record');
    }
    this.approvals.push(structuredClone(approval));
  }

  // A request is a proposal for an external authority, never execution evidence.
  // The authority must independently load its approved policy, measure the
  // tested tree, and issue a challenge. Neither the agent nor this broker
  // may select a signing key, assert approval, or upgrade the result's trust.
  prepareVerificationExecution({ criterionId, verificationClass, command, environment, commitSha, treeSha } = {}) {
    if (!this.runId) throw new ExecutionBrokerError('Independent verification requires an active persisted run');
    const contract = loadDevelopmentContract(this.contract.contractId, this.rootDir);
    const run = loadCurrentRunState(this.contract.contractId, this.runId, this.rootDir);
    if (!contract || !run || canonicalJson(contract) !== canonicalJson(this.contract) ||
        run.contractId !== contract.contractId || run.runId !== this.runId ||
        run.taskId !== contract.taskId || run.sourceFingerprint !== contract.sourceFingerprint) {
      throw new ExecutionBrokerError('Independent verification requires matching persisted contract and run');
    }
    if (checkContractStaleness(contract, this.rootDir).stale) throw new ExecutionBrokerError('Independent verification contract is stale');
    if (['ACCEPTED','BLOCKED'].includes(run.state)) throw new ExecutionBrokerError('Independent verification requires a non-final run');
    const policy = contract.approvalPolicy?.executionEvidencePolicy;
    const id = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
    const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
    if (!policy || policy.schemaVersion !== '1.0.0' || policy.required !== true ||
        typeof policy.authorityId !== 'string' || !id.test(policy.authorityId) ||
        typeof policy.repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(policy.repository) ||
        !Array.isArray(policy.commands) || policy.commands.length === 0) {
      throw new ExecutionBrokerError('Independent execution policy is missing or invalid');
    }
    const criterion = contract.acceptanceCriteria.find(item => item.id === criterionId);
    if (!criterion || criterion.requiredEvidence === false ||
        typeof verificationClass !== 'string' || !criterion.verificationType.includes(verificationClass) ||
        typeof environment !== 'string' || !id.test(environment) ||
        typeof command !== 'string' || !command || command !== command.trim() || /[\x00-\x1f\x7f]/.test(command) ||
        typeof commitSha !== 'string' || !sha.test(commitSha) ||
        typeof treeSha !== 'string' || !sha.test(treeSha) || commitSha.length !== treeSha.length) {
      throw new ExecutionBrokerError('Invalid independent verification request bindings');
    }
    const matches = policy.commands.filter(item => item && item.criterionId === criterionId &&
      item.verificationClass === verificationClass && item.command === command && item.environment === environment);
    if (matches.length !== 1) throw new ExecutionBrokerError('Verification command is not uniquely approved by the contract');
    const evaluation = this.evaluate({ command });
    if (evaluation.decision !== DECISIONS.ALLOW || !evaluation.mediationSupported ||
        evaluation.destructive || evaluation.remoteMutation ||
        ![BLAST_RADIUS.NONE, BLAST_RADIUS.PROJECT].includes(evaluation.blastRadius)) {
      throw new ExecutionBrokerError('Independent verification command blocked by execution safety policy', { evaluation });
    }
    // Use exact UTF-8 command bytes for execution provenance, not the legacy
    // safety fingerprint (which normalizes whitespace).
    return Object.freeze({
      schemaVersion: '1.0.0', kind: 'independent-execution-request',
      executionReceiptAuthenticated: false, authorityId: policy.authorityId,
      repository: policy.repository, contractId: contract.contractId, runId: run.runId,
      contractFingerprint: contractEvaluationFingerprint(contract), runRevision: run.stateRevision,
      criterionId, requirementId: criterion.requirementId ?? null,
      verificationClass, command, commandFingerprint: digestExecutionOutput(command),
      commitSha, treeSha, environment,
    });
  }

  execute({ command, spawnOptions = {}, approval = null, requireGuaranteedMediation = true } = {}) {
    const evaluation = this.evaluate({ command, approval });

    if (requireGuaranteedMediation && !evaluation.mediationSupported) {
      const err = new ExecutionBrokerError(
        `Execution blocked: ${evaluation.mediationLimitation}`,
        { evaluation, code: 'FAIL_CLOSED_UNSUPPORTED_MEDIATION' },
      );
      this.recordLog({ evaluation, executed: false, error: err.message });
      throw err;
    }

    if (evaluation.decision === DECISIONS.BLOCK) {
      const err = new ExecutionBrokerError(
        `Command execution blocked by safety policy: ${evaluation.blockers.join('; ')}`,
        { evaluation, blockers: evaluation.blockers },
      );
      this.recordLog({ evaluation, executed: false, error: err.message });
      throw err;
    }

    if (evaluation.decision === DECISIONS.REQUIRE_APPROVAL) {
      const err = new ExecutionBrokerError(
        `Command requires explicit approval: ${evaluation.approvalsNeeded.join('; ')}`,
        { evaluation, approvalsNeeded: evaluation.approvalsNeeded },
      );
      this.recordLog({ evaluation, executed: false, error: err.message });
      throw err;
    }

    const startTime = Date.now();
    const spawnArgs = process.platform === 'win32'
      ? ['cmd.exe', ['/d', '/s', '/c', command]]
      : ['/bin/sh', ['-c', command]];

    let spawnResult;
    try {
      spawnResult = spawnSync(spawnArgs[0], spawnArgs[1], {
        cwd: this.rootDir,
        encoding: 'utf8',
        ...spawnOptions,
      });
    } catch (spawnErr) {
      const logEntry = {
        evaluation,
        executed: false,
        error: spawnErr.message,
        timestamp: new Date().toISOString(),
      };
      this.recordLog(logEntry);
      throw spawnErr;
    }

    const durationMs = Date.now() - startTime;
    const logEntry = {
      evaluation,
      executed: true,
      executionReceiptAuthenticated: false,
      exitCode: spawnResult.status ?? 1,
      stdout: spawnResult.stdout ?? '',
      stderr: spawnResult.stderr ?? '',
      durationMs,
      timestamp: new Date().toISOString(),
    };

    this.recordLog(logEntry);

    return {
      success: spawnResult.status === 0,
      executionReceiptAuthenticated: false,
      exitCode: spawnResult.status ?? 1,
      stdout: spawnResult.stdout ?? '',
      stderr: spawnResult.stderr ?? '',
      evaluation,
      durationMs,
    };
  }

  recordLog(entry) {
    this.executionLog.push(entry);
    if (this.contract && this.runId) {
      try {
        const runDir = getRunDirectory(this.rootDir, this.contract.contractId, this.runId);
        if (fs.existsSync(runDir)) {
          const logPath = path.join(runDir, 'execution-broker-log.json');
          fs.writeFileSync(logPath, JSON.stringify(this.executionLog, null, 2), 'utf8');
        }
      } catch {
        // Logging write errors should not crash the broker
      }
    }
  }

  getExecutionLog() {
    return structuredClone(this.executionLog);
  }
}
