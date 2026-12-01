import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';

import {
  createDevelopmentContract,
  persistDevelopmentContract,
  createOrchestrationRun,
  persistRunStateRevision,
  createVerificationRecord,
  createReviewResult,
  ExecutionBroker,
  loadExecutionTrustPolicy,
  executeAuthenticatedVerification,
  verifyAuthenticatedExecutionRecord,
  executionReceiptSigningBytes,
  digestExecutionOutput,
  evaluateRun,
  decideAcceptance,
} from '../runtime/orchestration/index.mjs';
import { enforceAutopilotOrchestrationGate } from '../runtime/autopilot/orchestration-result-gate.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createSignedTransport({ privateKey, executionId = 'exec-001', stdout = 'ok\n', stderr = '', exitCode = 0, now = 1700000000000 }) {
  let seq = 0;
  return async ({ request, challenge, authorityId }) => {
    seq += 1;
    const execId = typeof executionId === 'function' ? executionId(seq) : executionId;
    const startedAt = new Date(now + 100).toISOString();
    const completedAt = new Date(now + 500).toISOString();
    const payload = {
      schemaVersion: '1.0.0',
      authorityId,
      executionId: execId,
      challenge,
      repository: request.repository,
      contractId: request.contractId,
      runId: request.runId,
      criterionId: request.criterionId,
      requirementId: request.requirementId,
      verificationClass: request.verificationClass,
      commandFingerprint: request.commandFingerprint,
      commitSha: request.commitSha,
      treeSha: request.treeSha,
      environment: request.environment,
      startedAt,
      completedAt,
      exitCode,
      stdoutSha256: digestExecutionOutput(stdout),
      stderrSha256: digestExecutionOutput(stderr),
    };
    const signature = sign(null, executionReceiptSigningBytes(payload), privateKey).toString('base64');
    return {
      receipt: { payload, signature },
      stdout,
      stderr,
      now: now + 600,
    };
  };
}

function setupProjectAndAuthority() {
  const rootDir = makeTempDir('dkf-ea04-proj-');
  const authorityDir = makeTempDir('dkf-ea04-auth-');
  const ledgerDir = path.join(authorityDir, 'ledger');
  fs.mkdirSync(ledgerDir, { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'docs', 'spec.md'), '# Spec\n\nEA-04 test spec.\n', 'utf8');
  fs.mkdirSync(path.join(rootDir, '.development-kit'), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, '.development-kit', 'configuration-registry.json'),
    JSON.stringify({ schemaVersion: '1.0.0', requirements: [] }, null, 2),
    'utf8',
  );

  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const policyPath = path.join(authorityDir, 'trust-policy.json');
  fs.writeFileSync(
    policyPath,
    JSON.stringify({
      schemaVersion: '1.0.0',
      authorities: [
        {
          id: 'ci-authority-1',
          kind: 'ed25519',
          publicKey: publicKeyPem,
          ledgerDirectory: ledgerDir,
          allowedRepositories: ['eybersjp/development-kit'],
          maxAgeMs: 300000,
        },
      ],
    }, null, 2),
    'utf8',
  );

  const trustPolicy = loadExecutionTrustPolicy({ policyPath });
  const command = 'node --version';
  const commitSha = 'a'.repeat(40);
  const treeSha = 'b'.repeat(40);

  const contract = createDevelopmentContract({
    projectId: 'DKF',
    contractId: 'INC-EA04-TEST',
    task: {
      id: 'EA04-T1',
      status: 'approved',
      objective: 'Verify authenticated execution receipts',
      scope: { in: ['runtime'], out: ['release'] },
      risk: { level: 1, reasons: ['test'] },
      acceptanceCriteria: [
        {
          id: 'AC-1',
          statement: 'Command succeeds under trusted authority',
          verificationType: ['test'],
        },
      ],
      approvalPolicy: {
        releaseApplicability: 'non-release',
        executionEvidencePolicy: {
          schemaVersion: '1.0.0',
          required: true,
          authorityId: 'ci-authority-1',
          repository: 'eybersjp/development-kit',
          commands: [
            {
              criterionId: 'AC-1',
              verificationClass: 'test',
              command,
              environment: 'ubuntu-latest',
            },
          ],
        },
      },
    },
    authoritativeSources: [{ path: 'docs/spec.md', kind: 'specification', authority: 'required' }],
    rootDir,
  });

  persistDevelopmentContract(contract, rootDir);
  const run = createOrchestrationRun({
    contract,
    runId: 'RUN-EA04-1',
    capabilities: { freshContext: true, shellExecution: true, fileRead: true, fileWrite: true },
  });
  persistRunStateRevision(run, rootDir);

  const verification = createVerificationRecord({
    contract,
    runId: run.runId,
    role: 'spec-verifier',
    sourceFingerprint: contract.sourceFingerprint,
    contextIsolation: 'rehydrated',
    criteria: [
      {
        id: 'AC-1',
        status: 'PASS',
        evidence: [{ type: 'test', deterministicVerification: true, command }],
      },
    ],
  });
  const review = createReviewResult({
    contract,
    runId: run.runId,
    role: 'code-reviewer',
    sourceFingerprint: contract.sourceFingerprint,
    verdict: 'PASS',
    findings: [],
  });

  return {
    rootDir,
    authorityDir,
    ledgerDir,
    policyPath,
    trustPolicy,
    privateKey,
    contract,
    run,
    verification,
    review,
    command,
    commitSha,
    treeSha,
    cleanup() {
      fs.rmSync(rootDir, { recursive: true, force: true });
      fs.rmSync(authorityDir, { recursive: true, force: true });
    },
  };
}

test('loadExecutionTrustPolicy rejects relative paths and invalid policies', () => {
  assert.throws(() => loadExecutionTrustPolicy({ policyPath: 'relative/policy.json' }), /Explicit absolute/);
  const dir = makeTempDir('dkf-ea04-badpol-');
  try {
    const p = path.join(dir, 'bad.json');
    fs.writeFileSync(p, JSON.stringify({ schemaVersion: '1.0.0', authorities: [] }), 'utf8');
    assert.throws(() => loadExecutionTrustPolicy({ policyPath: p }), /non-empty authorities/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('EA-04 positive end-to-end: broker -> authority transport -> evaluateRun -> persisted Autopilot gate ACCEPTED', async () => {
  const ctx = setupProjectAndAuthority();
  try {
    const broker = new ExecutionBroker({ contract: ctx.contract, runId: ctx.run.runId, rootDir: ctx.rootDir });
    const request = broker.prepareVerificationExecution({
      criterionId: 'AC-1',
      verificationClass: 'test',
      command: ctx.command,
      environment: 'ubuntu-latest',
      commitSha: ctx.commitSha,
      treeSha: ctx.treeSha,
    });
    assert.equal(request.executionReceiptAuthenticated, false);

    const receiptRecord = await executeAuthenticatedVerification({
      request,
      trustPolicy: ctx.trustPolicy,
      transport: createSignedTransport({ privateKey: ctx.privateKey, stdout: Buffer.from([0x00, 0x01, 0x7f, 0xff]) }),
      now: 1700000000000,
      consumeNow: 1700000000600,
    });
    assert.equal(receiptRecord.kind, 'authenticated-execution-receipt');

    const { acceptance, run: updatedRun } = evaluateRun({
      run: ctx.run,
      contract: ctx.contract,
      verification: ctx.verification,
      reviews: [ctx.review],
      executionReceipts: [receiptRecord],
      executionTrustPolicy: ctx.trustPolicy,
      expectedGitState: { commitSha: ctx.commitSha, treeSha: ctx.treeSha },
      rootDir: ctx.rootDir,
    });
    assert.deepEqual(acceptance.blockers, []);
    assert.deepEqual(acceptance.pending, []);
    assert.equal(acceptance.state, 'ACCEPTED');
    assert.equal(updatedRun.state, 'ACCEPTED');

    const autopilotState = {
      schemaVersion: '1.0.0',
      assuranceVersion: 1,
      projectId: 'DKF',
      currentStage: 'COMPLETE',
      completedStages: ['UNDERSTAND', 'DEFINE', 'DESIGN', 'PLAN', 'IMPLEMENT', 'VERIFY', 'REVIEW', 'SIMPLIFY', 'RELEASE'],
      orchestration: {
        activeContractId: ctx.contract.contractId,
        activeRunId: ctx.run.runId,
        sourceFingerprint: ctx.contract.sourceFingerprint,
      },
    };
    const gate = enforceAutopilotOrchestrationGate(
      autopilotState,
      {
        status: 'completed',
        orchestration: {
          activeContractId: ctx.contract.contractId,
          activeRunId: ctx.run.runId,
          sourceFingerprint: ctx.contract.sourceFingerprint,
        },
      },
      ctx.rootDir,
      {
        executionTrustPolicy: ctx.trustPolicy,
        expectedGitState: { commitSha: ctx.commitSha, treeSha: ctx.treeSha },
      },
    );
    assert.equal(gate.enforced, true);
    assert.equal(gate.orchestration.acceptanceState, 'ACCEPTED');
  } finally {
    ctx.cleanup();
  }
});

test('EA-04 adversarial: agent-authored E4/deterministic flags cannot satisfy executionEvidencePolicy', () => {
  const ctx = setupProjectAndAuthority();
  try {
    const forgedVerification = createVerificationRecord({
      contract: ctx.contract,
      runId: ctx.run.runId,
      role: 'spec-verifier',
      sourceFingerprint: ctx.contract.sourceFingerprint,
      contextIsolation: 'rehydrated',
      results: [
        {
          id: 'AC-1',
          status: 'PASS',
          evidence: [
            { type: 'test', deterministicVerification: true, command: ctx.command },
            { type: 'external', authoritativeExternalState: true, trustLevel: 'E4', summary: 'agent says pass' },
          ],
        },
      ],
    });
    const decision = decideAcceptance({
      contract: ctx.contract,
      verification: forgedVerification,
      reviews: [ctx.review],
      executionReceipts: [],
      executionTrustPolicy: ctx.trustPolicy,
      rootDir: ctx.rootDir,
    });
    assert.equal(decision.state, 'BLOCKED');
    assert.ok(decision.blockers.some((b) => b.code === 'MISSING_AUTHENTICATED_EXECUTION_RECEIPT'));
  } finally {
    ctx.cleanup();
  }
});

test('EA-04 adversarial: missing trust policy, tampered receipt, wrong tree, wrong run, and untrusted key fail closed', async () => {
  const ctx = setupProjectAndAuthority();
  try {
    const broker = new ExecutionBroker({ contract: ctx.contract, runId: ctx.run.runId, rootDir: ctx.rootDir });
    const request = broker.prepareVerificationExecution({
      criterionId: 'AC-1',
      verificationClass: 'test',
      command: ctx.command,
      environment: 'ubuntu-latest',
      commitSha: ctx.commitSha,
      treeSha: ctx.treeSha,
    });

    // Untrusted key rejected at transport
    const rogue = generateKeyPairSync('ed25519');
    await assert.rejects(
      () => executeAuthenticatedVerification({
        request,
        trustPolicy: ctx.trustPolicy,
        transport: createSignedTransport({ privateKey: rogue.privateKey, executionId: 'exec-rogue' }),
        now: 1700000000000,
        consumeNow: 1700000000600,
      }),
      /signature verification failed/,
    );

    // Transport-supplied response.now cannot bypass expired authority clock
    await assert.rejects(
      () => executeAuthenticatedVerification({
        request,
        trustPolicy: ctx.trustPolicy,
        transport: createSignedTransport({ privateKey: ctx.privateKey, executionId: 'exec-late' }),
        now: 1700000000000,
        consumeNow: 1700000400000,
      }),
      /Invalid or expired execution challenge/,
    );

    // Valid receipt for further adversarial acceptance tests
    const receiptRecord = await executeAuthenticatedVerification({
      request,
      trustPolicy: ctx.trustPolicy,
      transport: createSignedTransport({ privateKey: ctx.privateKey, executionId: 'exec-valid-1' }),
      now: 1700000000000,
      consumeNow: 1700000000600,
    });

    // 1. Missing trust policy
    const noPolicy = decideAcceptance({
      contract: ctx.contract,
      verification: ctx.verification,
      reviews: [ctx.review],
      executionReceipts: [receiptRecord],
      executionTrustPolicy: null,
      rootDir: ctx.rootDir,
    });
    assert.equal(noPolicy.state, 'BLOCKED');
    assert.ok(noPolicy.blockers.some((b) => b.code === 'MISSING_EXECUTION_TRUST_POLICY'));

    // 2. Tampered stdout
    const tampered = structuredClone(receiptRecord);
    tampered.stdout = 'tampered\n';
    const tamperedDecision = decideAcceptance({
      contract: ctx.contract,
      verification: ctx.verification,
      reviews: [ctx.review],
      executionReceipts: [tampered],
      executionTrustPolicy: ctx.trustPolicy,
      rootDir: ctx.rootDir,
    });
    assert.equal(tamperedDecision.state, 'BLOCKED');
    assert.ok(tamperedDecision.blockers.some((b) => b.code === 'INVALID_AUTHENTICATED_EXECUTION_RECEIPT'));

    // 3. Wrong treeSha
    const wrongTree = decideAcceptance({
      contract: ctx.contract,
      verification: ctx.verification,
      reviews: [ctx.review],
      executionReceipts: [receiptRecord],
      executionTrustPolicy: ctx.trustPolicy,
      expectedGitState: { commitSha: ctx.commitSha, treeSha: 'c'.repeat(40) },
      rootDir: ctx.rootDir,
    });
    assert.equal(wrongTree.state, 'BLOCKED');
    assert.ok(wrongTree.blockers.some((b) => b.code === 'INVALID_AUTHENTICATED_EXECUTION_RECEIPT'));

    // 3b. Missing expectedGitState fails closed
    const missingGit = decideAcceptance({
      contract: ctx.contract,
      verification: ctx.verification,
      reviews: [ctx.review],
      executionReceipts: [receiptRecord],
      executionTrustPolicy: ctx.trustPolicy,
      rootDir: ctx.rootDir,
    });
    assert.equal(missingGit.state, 'BLOCKED');
    assert.ok(missingGit.blockers.some((b) => b.code === 'MISSING_EXPECTED_GIT_STATE'));

    // 4. Persisted Autopilot gate fails closed if trustPolicy is omitted on recomputation
    evaluateRun({
      run: ctx.run,
      contract: ctx.contract,
      verification: ctx.verification,
      reviews: [ctx.review],
      executionReceipts: [receiptRecord],
      executionTrustPolicy: ctx.trustPolicy,
      expectedGitState: { commitSha: ctx.commitSha, treeSha: ctx.treeSha },
      rootDir: ctx.rootDir,
    });
    const autopilotState = {
      schemaVersion: '1.0.0',
      assuranceVersion: 1,
      projectId: 'DKF',
      currentStage: 'COMPLETE',
      completedStages: ['UNDERSTAND', 'DEFINE', 'DESIGN', 'PLAN', 'IMPLEMENT', 'VERIFY', 'REVIEW', 'SIMPLIFY', 'RELEASE'],
      orchestration: {
        activeContractId: ctx.contract.contractId,
        activeRunId: ctx.run.runId,
        sourceFingerprint: ctx.contract.sourceFingerprint,
      },
    };
    assert.throws(
      () => enforceAutopilotOrchestrationGate(
        autopilotState,
        {
          status: 'completed',
          orchestration: {
            activeContractId: ctx.contract.contractId,
            activeRunId: ctx.run.runId,
            sourceFingerprint: ctx.contract.sourceFingerprint,
          },
        },
        ctx.rootDir,
      ),
      /Persisted verification or acceptance is not valid/,
    );
  } finally {
    ctx.cleanup();
  }
});
