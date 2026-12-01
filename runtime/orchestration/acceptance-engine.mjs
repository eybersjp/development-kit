import { checkContractStaleness, validateDevelopmentContract } from './development-contract.mjs';
import { validateControlManifest, validateVerificationRecord } from './evidence-store.mjs';
import { validateReviewResult } from './review-result.mjs';
import { validateArchitectureDrift } from './architecture-drift.mjs';
import { resolveContractGateProfiles } from './gate-profiles.mjs';
import { buildAuthorityGraphFromContract } from './authority-graph.mjs';
import { digestExecutionOutput } from './execution-receipt.mjs';
import { verifyAuthenticatedExecutionRecord } from './execution-authority.mjs';
import {
  resolveDefinitionOfDone,
  validateRequirementTestMapping,
  evaluateApplicableRoles,
} from './definition-of-done.mjs';
import { evaluatePolicyWeakening, evaluateGitPolicyWeakening } from './policy-guard.mjs';
import {
  evaluateConfigurationReadiness,
  loadConfigurationRegistry,
  loadConfigurationGateState,
  REQUIREMENT_STATUSES,
  GATE_STATES,
} from './configuration-readiness.mjs';

const ACCEPTANCE_STATES = Object.freeze(['ACCEPTED', 'PENDING', 'BLOCKED']);

export class AcceptanceEngineError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AcceptanceEngineError';
  }
}

function object(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validApproval(approval, contract) {
  return object(approval)
    && typeof approval.id === 'string'
    && approval.status === 'approved'
    && approval.contractId === contract.contractId
    && approval.sourceFingerprint === contract.sourceFingerprint;
}

function normalizeVerificationRequirement(value) {
  if (typeof value !== 'string' || !value.trim()) throw new AcceptanceEngineError('requiredVerification entries must be non-empty strings');
  return value.trim().toLowerCase().replace(/[\s_]+/g, '-');
}

function canonicalVerificationClass(value) {
  const normalized = normalizeVerificationRequirement(value);
  const aliases = new Map([
    ['tests', 'test'],
    ['unit', 'test'],
    ['unit-test', 'test'],
    ['unit-tests', 'test'],
    ['integration', 'test'],
    ['integration-test', 'test'],
    ['integration-tests', 'test'],
    ['regression', 'test'],
    ['regression-test', 'test'],
    ['regression-tests', 'test'],
    ['browser-test', 'browser'],
    ['browser-tests', 'browser'],
    ['typecheck', 'command'],
    ['type-check', 'command'],
    ['type-checking', 'command'],
    ['lint', 'command'],
    ['linting', 'command'],
    ['config', 'configuration'],
  ]);
  return aliases.get(normalized) ?? normalized;
}

function verificationRequirementCovered(requirement, verification, controlsByDomain, architectureDrift, reviewByRole) {
  const normalized = normalizeVerificationRequirement(requirement);
  if (normalized === 'security' || normalized === 'security-audit') {
    return controlsByDomain.get('security')?.verdict === 'PASS' ||
      (verification?.verdict === 'PASS' && verification.criteria.some((c) => c.status === 'PASS' && Array.isArray(c.verificationType) && c.verificationType.some((t) => canonicalVerificationClass(t) === 'security')));
  }
  if (normalized === 'specification') return verification?.verdict === 'PASS';
  if (normalized === 'architecture-verification') {
    return architectureDrift?.verdict === 'PASS' || reviewByRole?.get('architecture-reviewer')?.verdict === 'PASS' ||
      (verification?.verdict === 'PASS' && verification.criteria.some((c) => c.status === 'PASS' && Array.isArray(c.verificationType) && c.verificationType.some((t) => canonicalVerificationClass(t) === 'architecture-verification')));
  }
  if (!verification || verification.verdict !== 'PASS') return false;

  const requiredClass = canonicalVerificationClass(normalized);
  return verification.criteria.some((criterion) => criterion.status === 'PASS'
    && Array.isArray(criterion.verificationType)
    && criterion.verificationType.some((type) => canonicalVerificationClass(type) === requiredClass));
}

function deriveRequiredGates(contract) {
  return resolveContractGateProfiles(contract, {
    touchesUi: contract.designConstraints.length > 0
      || contract.authoritativeSources.some((source) => source.kind === 'design-authority' || /(^|\/)design\.md$/i.test(source.path)),
    securitySensitive: contract.securityConstraints.length > 0 || contract.risk.level >= 3,
    architectureSensitive: contract.risk.level >= 3 || contract.requiredReviewers.includes('architecture-reviewer'),
  });
}

export function decideAcceptance({
  contract,
  verification,
  reviews = [],
  controlManifests = [],
  approvals = [],
  architectureDrift = null,
  configurationReadiness = null,
  executionReceipts = [],
  executionTrustPolicy = null,
  expectedGitState = null,
  policyGuardBaseRef = null,
  enforceAssurance = false,
  rootDir = process.cwd(),
  createdAt = new Date().toISOString(),
} = {}) {
  validateDevelopmentContract(contract);
  if (!Array.isArray(approvals)) throw new AcceptanceEngineError('approvals must be an array');
  if (!Array.isArray(executionReceipts)) throw new AcceptanceEngineError('executionReceipts must be an array');
  const validApprovals = new Set(approvals.filter((approval) => validApproval(approval, contract)).map((approval) => approval.id));
  const blockers = [];
  const pending = [];
  const requiredGates = deriveRequiredGates(contract);
  let evidenceRunId = null;

  const staleness = checkContractStaleness(contract, rootDir);
  if (staleness.stale) blockers.push({ code: 'STALE_CONTRACT', detail: staleness.changes });

  if (!verification) {
    pending.push({ code: 'MISSING_VERIFICATION' });
  } else {
    validateVerificationRecord(verification);
    evidenceRunId = verification.runId;
    if (verification.contractId !== contract.contractId) blockers.push({ code: 'VERIFICATION_CONTRACT_MISMATCH' });
    if (verification.sourceFingerprint !== contract.sourceFingerprint) blockers.push({ code: 'VERIFICATION_SOURCE_MISMATCH' });
    // A structurally valid record is not necessarily the approved contract's record.
    // Bind every criterion and its evidence policy before allowing acceptance.
    const expected = new Map(contract.acceptanceCriteria.map(c => [c.id, c]));
    const observed = new Map(verification.criteria.map(c => [c.id, c]));
    const types = values => [...new Set((values ?? []).map(normalizeVerificationRequirement))].sort();
    for (const [id, criterion] of expected) {
      const result = observed.get(id);
      if (!result) {
        blockers.push({ code: 'VERIFICATION_CRITERION_MISSING', criterionId: id });
        continue;
      }
      if (result.statement.trim() !== criterion.statement.trim()
          || (result.requiredEvidence !== false) !== (criterion.requiredEvidence !== false)
          || JSON.stringify(types(result.verificationType)) !== JSON.stringify(types(criterion.verificationType))) {
        blockers.push({ code: 'VERIFICATION_CRITERION_POLICY_MISMATCH', criterionId: id });
      }
    }
    for (const id of observed.keys()) {
      if (!expected.has(id)) blockers.push({ code: 'VERIFICATION_CRITERION_UNEXPECTED', criterionId: id });
    }
    if (verification.verdict === 'FAIL') blockers.push({ code: 'VERIFICATION_FAILED' });
    if (verification.verdict === 'INCOMPLETE') pending.push({ code: 'VERIFICATION_INCOMPLETE' });
  }

  // Mandatory project-owned verifier bindings are immutable contract policy.
  // Every extension result must be independently reflected in canonical
  // verification evidence. Omitting a failed extension cannot make ACCEPTED.
  const requiredExtensions = contract.approvalPolicy?.requiredExtensions ?? [];
  if (!Array.isArray(requiredExtensions)) {
    blockers.push({ code: 'INVALID_REQUIRED_EXTENSION_POLICY' });
  } else {
    for (const item of requiredExtensions) {
      if (!item || typeof item.extensionId !== 'string' || !item.extensionId.trim() ||
          typeof item.criterionId !== 'string' || !item.criterionId.trim()) {
        blockers.push({ code: 'INVALID_REQUIRED_EXTENSION_BINDING' });
        continue;
      }
      if (!contract.acceptanceCriteria.some(criterion => criterion.id === item.criterionId)) {
        blockers.push({ code: 'EXTENSION_CRITERION_NOT_IN_CONTRACT', extensionId: item.extensionId });
        continue;
      }
      const criterion = verification?.criteria?.find(x => x.id === item.criterionId);
      if (!criterion || criterion.status === 'UNVERIFIED' || criterion.status === 'PARTIAL') {
        pending.push({ code: 'REQUIRED_EXTENSION_UNVERIFIED', extensionId: item.extensionId, criterionId: item.criterionId });
      } else if (criterion.status !== 'PASS') {
        blockers.push({ code: 'REQUIRED_EXTENSION_FAILED', extensionId: item.extensionId, criterionId: item.criterionId });
      } else if (!Array.isArray(criterion.evidence) || criterion.evidence.length === 0) {
        blockers.push({ code: 'REQUIRED_EXTENSION_EVIDENCE_MISSING', extensionId: item.extensionId, criterionId: item.criterionId });
      } else {
        const matchingExtensionEvidence = criterion.evidence.filter(ev =>
          ev && (ev.extensionId === item.extensionId || ev.id === item.extensionId)
        );
        if (matchingExtensionEvidence.length === 0) {
          blockers.push({
            code: 'REQUIRED_EXTENSION_EVIDENCE_UNBOUND',
            extensionId: item.extensionId,
            criterionId: item.criterionId,
          });
        } else {
          for (const ev of matchingExtensionEvidence) {
            if (ev.result && ev.result !== 'PASS' && ev.status !== 'PASS') {
              blockers.push({
                code: 'REQUIRED_EXTENSION_EVIDENCE_FAILED',
                extensionId: item.extensionId,
                criterionId: item.criterionId,
              });
            } else if (ev.sourceFingerprint && ev.sourceFingerprint !== contract.sourceFingerprint) {
              blockers.push({
                code: 'REQUIRED_EXTENSION_SOURCE_MISMATCH',
                extensionId: item.extensionId,
                criterionId: item.criterionId,
              });
            } else if (ev.criterionId && ev.criterionId !== item.criterionId) {
              blockers.push({
                code: 'REQUIRED_EXTENSION_CRITERION_MISMATCH',
                extensionId: item.extensionId,
                criterionId: item.criterionId,
              });
            }
          }
        }
      }
    }
  }

  if (!Array.isArray(reviews)) throw new AcceptanceEngineError('reviews must be an array');
  const reviewByRole = new Map();
  for (const review of reviews) {
    validateReviewResult(review);
    if (review.contractId !== contract.contractId || review.sourceFingerprint !== contract.sourceFingerprint) {
      blockers.push({ code: 'REVIEW_CONTEXT_MISMATCH', role: review.role });
      continue;
    }
    if (evidenceRunId && review.runId !== evidenceRunId) {
      blockers.push({ code: 'REVIEW_RUN_MISMATCH', role: review.role, expectedRunId: evidenceRunId, actualRunId: review.runId });
      continue;
    }
    if (reviewByRole.has(review.role)) throw new AcceptanceEngineError(`Duplicate review role result: ${review.role}`);
    reviewByRole.set(review.role, review);
    if (review.verdict === 'FAIL') blockers.push({ code: 'REVIEW_FAILED', role: review.role });
    if (review.verdict === 'INCOMPLETE') pending.push({ code: 'REVIEW_INCOMPLETE', role: review.role });
    for (const finding of review.findings) {
      if (finding.disposition === 'ACCEPTED_RISK' && !validApprovals.has(finding.approvalId)) {
        pending.push({
          code: 'MISSING_ACCEPTED_RISK_APPROVAL',
          role: review.role,
          findingId: finding.id,
          approvalId: finding.approvalId,
        });
      }
    }
  }
  for (const role of requiredGates.reviewers) {
    if (!reviewByRole.has(role)) pending.push({ code: 'MISSING_REQUIRED_REVIEW', role });
  }

  if (!Array.isArray(controlManifests)) throw new AcceptanceEngineError('controlManifests must be an array');
  const controlsByDomain = new Map();
  for (const manifest of controlManifests) {
    validateControlManifest(manifest);
    if (manifest.contractId !== contract.contractId) blockers.push({ code: 'CONTROL_CONTRACT_MISMATCH', domain: manifest.domain });
    if (evidenceRunId && manifest.runId !== evidenceRunId) {
      blockers.push({ code: 'CONTROL_RUN_MISMATCH', domain: manifest.domain, expectedRunId: evidenceRunId, actualRunId: manifest.runId });
      continue;
    }
    if (controlsByDomain.has(manifest.domain)) throw new AcceptanceEngineError(`Duplicate control manifest domain: ${manifest.domain}`);
    controlsByDomain.set(manifest.domain, manifest);
    if (manifest.verdict === 'FAIL') blockers.push({ code: 'CONTROL_FAILED', domain: manifest.domain });
    if (manifest.verdict === 'INCOMPLETE') pending.push({ code: 'CONTROL_INCOMPLETE', domain: manifest.domain });
  }
  for (const domain of requiredGates.controlDomains) {
    if (!controlsByDomain.has(domain)) pending.push({ code: 'MISSING_CONTROL_DOMAIN', domain });
  }

  // When a source-bound contract requires gate profiles, inspect every
  // composed verification class; no independent caller can silently omit it.
  const requiredClasses = (contract.approvalPolicy?.requiredGateProfileIds?.length ||
    contract.approvalPolicy?.targetCapabilities?.length ||
    (contract.risk?.level ?? 0) >= 3 ||
    (requiredGates.appliedProfiles?.length ?? 0) > 0)
    ? requiredGates.verification : contract.requiredVerification;
  for (const requirement of requiredClasses) {
    if (!verificationRequirementCovered(requirement, verification, controlsByDomain, architectureDrift, reviewByRole)) {
      pending.push({ code: 'MISSING_REQUIRED_VERIFICATION', verification: requirement });
    }
  }

  if (architectureDrift) {
    validateArchitectureDrift(architectureDrift);
    if (architectureDrift.verdict !== 'PASS') blockers.push({ code: 'ARCHITECTURE_DRIFT_BLOCKED', findings: architectureDrift.findings });
  } else if (requiredGates.reviewers.includes('architecture-reviewer')) {
    pending.push({ code: 'MISSING_ARCHITECTURE_DRIFT_REVIEW' });
  }

  for (const approvalId of requiredGates.humanApprovals) {
    if (!validApprovals.has(approvalId)) pending.push({ code: 'MISSING_REQUIRED_APPROVAL', approvalId });
  }

  // Authenticated execution policy enforcement (EA-04).
  // Agent-authored status, evidence type, trust flags, hashes or role labels
  // cannot satisfy executionEvidencePolicy; only receipts verified against an
  // independently controlled trust policy and durable challenge ledger may pass.
  const execPolicy = contract.approvalPolicy?.executionEvidencePolicy;
  const assuranceRequired = enforceAssurance === true
    || contract.approvalPolicy?.requireAuthenticatedExecution === true
    || contract.approvalPolicy?.assuranceVersion === 1
    || Boolean(executionTrustPolicy);
  if (assuranceRequired && (execPolicy === undefined || execPolicy === null)) {
    blockers.push({ code: 'MISSING_EXECUTION_EVIDENCE_POLICY' });
    if (!executionTrustPolicy) {
      blockers.push({ code: 'MISSING_EXECUTION_TRUST_POLICY' });
    }
  }
  if (execPolicy !== undefined && execPolicy !== null) {
    const idRe = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
    const repoRe = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
    const validPolicy = object(execPolicy)
      && execPolicy.schemaVersion === '1.0.0'
      && execPolicy.required === true
      && typeof execPolicy.authorityId === 'string' && idRe.test(execPolicy.authorityId)
      && typeof execPolicy.repository === 'string' && repoRe.test(execPolicy.repository)
      && Array.isArray(execPolicy.commands) && execPolicy.commands.length > 0;
    if (!validPolicy) {
      blockers.push({ code: 'INVALID_EXECUTION_EVIDENCE_POLICY' });
    } else if (!executionTrustPolicy) {
      blockers.push({ code: 'MISSING_EXECUTION_TRUST_POLICY', authorityId: execPolicy.authorityId });
    } else if (!evidenceRunId) {
      blockers.push({ code: 'MISSING_EXECUTION_RUN_BINDING' });
    } else {
      const expectedCommitSha = expectedGitState?.commitSha ?? execPolicy.expectedCommitSha ?? null;
      const expectedTreeSha = expectedGitState?.treeSha ?? execPolicy.expectedTreeSha ?? null;
      const gitShaRe = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
      if (!expectedCommitSha || !expectedTreeSha || !gitShaRe.test(expectedCommitSha) || !gitShaRe.test(expectedTreeSha)) {
        blockers.push({ code: 'MISSING_EXPECTED_GIT_STATE' });
      }
      const coveredCriteria = new Set(execPolicy.commands.map((c) => c?.criterionId).filter(Boolean));
      for (const criterion of contract.acceptanceCriteria) {
        if (criterion.requiredEvidence !== false && !coveredCriteria.has(criterion.id)) {
          blockers.push({ code: 'EXECUTION_POLICY_INCOMPLETE_COVERAGE', criterionId: criterion.id });
        }
      }
      for (const cmd of execPolicy.commands) {
        if (!object(cmd) || typeof cmd.criterionId !== 'string' || typeof cmd.verificationClass !== 'string'
            || typeof cmd.command !== 'string' || typeof cmd.environment !== 'string') {
          blockers.push({ code: 'INVALID_EXECUTION_EVIDENCE_POLICY_COMMAND' });
          continue;
        }
        const criterion = contract.acceptanceCriteria.find((c) => c.id === cmd.criterionId);
        if (!criterion) {
          blockers.push({ code: 'EXECUTION_POLICY_CRITERION_NOT_IN_CONTRACT', criterionId: cmd.criterionId });
          continue;
        }
        const expectedCommandFingerprint = digestExecutionOutput(cmd.command);
        const candidates = executionReceipts.filter((r) => object(r)
          && r.criterionId === cmd.criterionId
          && r.verificationClass === cmd.verificationClass
          && r.commandFingerprint === expectedCommandFingerprint
          && r.environment === cmd.environment);
        if (candidates.length === 0) {
          blockers.push({
            code: 'MISSING_AUTHENTICATED_EXECUTION_RECEIPT',
            criterionId: cmd.criterionId,
            verificationClass: cmd.verificationClass,
            environment: cmd.environment,
          });
          continue;
        }
        let verifiedMatch = false;
        let lastError = 'Receipt verification failed';
        for (const candidate of candidates) {
          try {
            verifyAuthenticatedExecutionRecord({
              record: candidate,
              expected: {
                authorityId: execPolicy.authorityId,
                repository: execPolicy.repository,
                contractId: contract.contractId,
                runId: evidenceRunId,
                criterionId: cmd.criterionId,
                requirementId: criterion.requirementId ?? null,
                verificationClass: cmd.verificationClass,
                commandFingerprint: expectedCommandFingerprint,
                environment: cmd.environment,
                commitSha: expectedGitState?.commitSha ?? execPolicy.expectedCommitSha ?? null,
                treeSha: expectedGitState?.treeSha ?? execPolicy.expectedTreeSha ?? null,
              },
              trustPolicy: executionTrustPolicy,
            });
            verifiedMatch = true;
            break;
          } catch (err) {
            lastError = err.message;
          }
        }
        if (!verifiedMatch) {
          blockers.push({
            code: 'INVALID_AUTHENTICATED_EXECUTION_RECEIPT',
            criterionId: cmd.criterionId,
            verificationClass: cmd.verificationClass,
            environment: cmd.environment,
            reason: lastError,
          });
        }
      }
    }
  }

  // Stack-aware Definition of Done enforcement (EA-05)
  const dodConfig = contract.approvalPolicy?.definitionOfDone;
  if (dodConfig !== undefined && dodConfig !== null) {
    try {
      const resolvedDod = resolveDefinitionOfDone({
        stacks: dodConfig.stacks ?? ['general'],
        customProfiles: dodConfig.customProfiles ?? {},
        riskLevel: contract.risk?.level ?? 1,
        exceptions: dodConfig.exceptions ?? [],
      });
      if (Array.isArray(dodConfig.requirements) && dodConfig.requirements.length > 0) {
        const mappingResult = validateRequirementTestMapping({
          dod: resolvedDod,
          requirements: dodConfig.requirements,
          criteria: contract.acceptanceCriteria,
          testMappings: dodConfig.testMappings ?? [],
        });
        for (const b of mappingResult.blockers) blockers.push(b);
      }
      const roleResult = evaluateApplicableRoles({
        dod: resolvedDod,
        completedReviews: reviews.map((r) => ({
          role: r.role,
          verdict: r.verdict,
          actorId: r.reviewerId ?? r.actorId ?? r.role,
        })),
        implementationActorId: dodConfig.implementationActorId ?? null,
      });
      for (const b of roleResult.blockers) blockers.push(b);
    } catch (err) {
      blockers.push({ code: 'INVALID_DEFINITION_OF_DONE_POLICY', reason: err.message });
    }
  }

  // Operational Policy Guard enforcement in acceptance path
  const policyGuardConfig = contract.approvalPolicy?.policyGuard;
  const trustedBaseRef = typeof policyGuardBaseRef === 'string' && policyGuardBaseRef.trim()
    ? policyGuardBaseRef.trim()
    : (typeof policyGuardConfig?.baseRef === 'string' && policyGuardConfig.baseRef.trim() ? policyGuardConfig.baseRef.trim() : null);
  if (!trustedBaseRef && (contract.approvalPolicy?.policyGuardRequired === true || contract.approvalPolicy?.assuranceVersion === 1)) {
    blockers.push({ code: 'MISSING_POLICY_GUARD_BASELINE', source: 'policy-guard' });
  } else if (trustedBaseRef || (policyGuardConfig !== undefined && policyGuardConfig !== null)) {
    const guardResult = trustedBaseRef
      ? evaluateGitPolicyWeakening({
          cwd: rootDir,
          baseRef: trustedBaseRef,
          headRef: typeof policyGuardBaseRef === 'string' && policyGuardBaseRef.trim()
            ? 'HEAD'
            : (typeof policyGuardConfig?.headRef === 'string' && policyGuardConfig.headRef.trim() ? policyGuardConfig.headRef.trim() : 'HEAD'),
          approvals,
          actorId: policyGuardConfig?.actorId ?? null,
          contract,
        })
      : evaluatePolicyWeakening({
          changedFiles: policyGuardConfig.changedFiles ?? [],
          deletedFiles: policyGuardConfig.deletedFiles ?? [],
          fileDiffs: policyGuardConfig.fileDiffs ?? {},
          approvals,
          actorId: policyGuardConfig.actorId ?? null,
          contract,
        });
    if (!guardResult.allowed) {
      for (const b of guardResult.blockers) blockers.push({ ...b, source: 'policy-guard' });
    }
  }

  // Authority Graph completeness check
  if (verification && verification.verdict === 'PASS') {
    const authGraph = buildAuthorityGraphFromContract({ contract, verification, rootDir });
    const trace = authGraph.validateTraceability();
    if (!trace.complete) {
      blockers.push({
        code: 'AUTHORITY_GRAPH_INCOMPLETE',
        detail: {
          orphanTasks: trace.orphanTasks,
          unverifiedRequirements: trace.unverifiedRequirements,
          uncoveredCriteria: trace.uncoveredCriteria,
          supersededNodesInUse: trace.supersededNodesInUse,
        },
      });
    }
  }

  // Configuration Readiness evaluation
  let configGate = configurationReadiness;
  if (!configGate) {
    try {
      const registry = loadConfigurationRegistry(rootDir);
      if (registry && Array.isArray(registry.requirements) && registry.requirements.length > 0) {
        configGate = evaluateConfigurationReadiness({
          rootDir,
          requirements: registry.requirements,
          activeContractId: contract.contractId,
          activeRunId: evidenceRunId,
        });
      }
    } catch {
      // Configuration registry is optional for projects with no configuration requirements
    }
  }

  if (configGate) {
    if (configGate.state === GATE_STATES.WAITING_FOR_USER) {
      blockers.push({
        code: 'CONFIGURATION_ACTION_REQUIRED',
        detail: 'Configuration requires Product Owner action before acceptance',
        blockingRequirements: configGate.blockingRequirements,
      });
    } else if (configGate.state === GATE_STATES.BLOCKED) {
      blockers.push({
        code: 'CONFIGURATION_INVALID',
        detail: 'Configuration is invalid or blocked',
        blockingRequirements: configGate.blockingRequirements,
      });
    }

    // Check if any requirement required by release is deferred or missing
    if (Array.isArray(configGate.deferredRequirements)) {
      try {
        const registry = loadConfigurationRegistry(rootDir);
        for (const defId of configGate.deferredRequirements) {
          const req = registry.requirements.find((r) => r.id === defId);
          if (req && req.requiredBy === 'release') {
            blockers.push({
              code: 'CONFIGURATION_RELEASE_REQUIREMENT_MISSING',
              requirementId: defId,
              detail: `Release-critical configuration requirement ${defId} (${req.name}) remains unresolved`,
            });
          } else if (req && req.requiredBy === 'runtime-verification') {
            pending.push({
              code: 'CONFIGURATION_VERIFICATION_DEFERRED',
              requirementId: defId,
              detail: `Configuration requirement ${defId} (${req.name}) was deferred; dependent criteria remain unverified`,
            });
          }
        }
      } catch {}
    }
  }

  const state = blockers.length > 0 ? 'BLOCKED' : pending.length > 0 ? 'PENDING' : 'ACCEPTED';
  const record = {
    schemaVersion: '1.0.0',
    contractId: contract.contractId,
    taskId: contract.taskId,
    runId: evidenceRunId,
    sourceFingerprint: contract.sourceFingerprint,
    createdAt,
    state,
    verificationVerdict: verification?.verdict ?? null,
    requiredGates,
    requiredVerification: [...contract.requiredVerification],
    requiredReviewers: [...requiredGates.reviewers],
    completedReviewers: [...reviewByRole.entries()].filter(([, review]) => review.verdict === 'PASS').map(([role]) => role).sort(),
    blockers,
    pending,
  };
  validateAcceptanceRecord(record);
  return record;
}

export function validateAcceptanceRecord(record) {
  if (!object(record)) throw new AcceptanceEngineError('acceptance record is required');
  if (!ACCEPTANCE_STATES.includes(record.state)) throw new AcceptanceEngineError(`Unsupported acceptance state: ${record.state}`);
  if (record.runId !== null && (typeof record.runId !== 'string' || !record.runId.trim())) throw new AcceptanceEngineError('Acceptance record runId must be a non-empty string or null');
  if (!Array.isArray(record.blockers) || !Array.isArray(record.pending)) throw new AcceptanceEngineError('Acceptance record requires blocker and pending arrays');
  if (!object(record.requiredGates)
      || !Array.isArray(record.requiredGates.reviewers)
      || !Array.isArray(record.requiredGates.controlDomains)
      || !Array.isArray(record.requiredGates.humanApprovals)) {
    throw new AcceptanceEngineError('Acceptance record requires derived gate metadata');
  }
  if (!Array.isArray(record.requiredVerification)) throw new AcceptanceEngineError('Acceptance record requires requiredVerification metadata');
  const expected = record.blockers.length > 0 ? 'BLOCKED' : record.pending.length > 0 ? 'PENDING' : 'ACCEPTED';
  if (record.state !== expected) throw new AcceptanceEngineError(`Acceptance state must equal computed state ${expected}`);
  if (record.state === 'ACCEPTED' && (record.blockers.length || record.pending.length)) throw new AcceptanceEngineError('Accepted record may not contain unresolved gates');
  return true;
}

export const evaluateAcceptance = decideAcceptance;
export { ACCEPTANCE_STATES };
