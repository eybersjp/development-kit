import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import { prepareTaskRun } from '../runtime/orchestration/index.mjs';
import { digestExecutionOutput } from '../runtime/orchestration/execution-receipt.mjs';
import path from 'node:path';

import {
  ExecutionBroker,
  ExecutionBrokerError,
  OPERATION_CLASSES,
} from '../runtime/orchestration/execution-broker.mjs';
import {
  BLAST_RADIUS,
  DECISIONS,
  fingerprintCommand,
} from '../runtime/orchestration/execution-safety.mjs';

import { createDevelopmentContract } from '../runtime/orchestration/development-contract.mjs';

function mockContract(overrides = {}) {
  const rootDir = path.resolve('.');
  const task = {
    id: 'TASK-01',
    projectId: 'test-project',
    status: 'approved',
    objective: 'Test execution broker',
    scope: { in: ['runtime/'], out: [] },
    requirements: ['req-1'],
    acceptanceCriteria: [
      {
        id: 'AC-1',
        statement: 'Criteria 1',
        source: null,
        verificationType: ['test'],
        requiredEvidence: true,
      },
    ],
    architectureConstraints: [],
    designConstraints: [],
    securityConstraints: [],
    executionSafety: {
      resourceScope: 'project-only',
      destructiveOperations: 'explicit-approval',
      remoteMutation: 'explicit-contract',
      ...overrides.executionSafety,
    },
    risk: { level: 1, reasons: [] },
    requiredVerification: ['test'],
    requiredReviewers: ['code-reviewer'],
    correctionPolicy: { maxAttempts: 3 },
    ...overrides,
  };

  return createDevelopmentContract({
    rootDir,
    projectId: 'test-project',
    task,
    authoritativeSources: [
      {
        path: 'package.json',
        kind: 'project-source',
        authority: 'required',
        sections: [],
      },
    ],
  });
}

test('ExecutionBroker evaluates non-destructive commands cleanly and permits execution', () => {
  const broker = new ExecutionBroker({
    contract: mockContract(),
    runId: 'RUN-001',
  });

  const evaluation = broker.evaluate({ command: 'node -v' });
  assert.equal(evaluation.decision, DECISIONS.ALLOW);
  assert.equal(evaluation.destructive, false);
  assert.equal(evaluation.remoteMutation, false);
  assert.equal(evaluation.mediationSupported, true);

  const execResult = broker.execute({ command: 'node -v' });
  assert.equal(execResult.success, true);
  assert.equal(execResult.exitCode, 0);
  assert.match(execResult.stdout, /^v\d+\./);
  assert.equal(broker.getExecutionLog().length, 1);
});

test('ExecutionBroker blocks host-wide destructive commands like docker rm -f $(docker ps -aq)', () => {
  const broker = new ExecutionBroker({
    contract: mockContract(),
    runId: 'RUN-001',
  });

  const command = 'docker rm -f $(docker ps -aq)';
  const evaluation = broker.evaluate({ command });
  assert.equal(evaluation.decision, DECISIONS.BLOCK);
  assert.equal(evaluation.blastRadius, BLAST_RADIUS.HOST_WIDE);

  assert.throws(
    () => broker.execute({ command }),
    (err) => {
      assert.ok(err instanceof ExecutionBrokerError);
      assert.match(err.message, /Command execution blocked by safety policy/);
      return true;
    },
  );
});

test('ExecutionBroker requires approval for project-scoped destructive operations and allows once approved', () => {
  const broker = new ExecutionBroker({
    contract: mockContract(),
    runId: 'RUN-001',
  });

  const command = 'rm -rf .next';
  const pendingEval = broker.evaluate({ command });
  assert.equal(pendingEval.decision, DECISIONS.REQUIRE_APPROVAL);

  assert.throws(
    () => broker.execute({ command }),
    (err) => {
      assert.ok(err instanceof ExecutionBrokerError);
      assert.match(err.message, /Command requires explicit approval/);
      return true;
    },
  );

  // Register approval matching fingerprint
  broker.registerApproval({
    commandFingerprint: fingerprintCommand(command),
    destructiveOperations: true,
  });

  const approvedEval = broker.evaluate({ command });
  assert.equal(approvedEval.decision, DECISIONS.ALLOW);
});

test('ExecutionBroker fails closed when host capability guaranteedMediation is false and mediation is required', () => {
  const broker = new ExecutionBroker({
    contract: mockContract(),
    runId: 'RUN-001',
    capabilities: { guaranteedMediation: false },
  });

  const evaluation = broker.evaluate({ command: 'node -v' });
  assert.equal(evaluation.mediationSupported, false);
  assert.match(evaluation.mediationLimitation, /Host environment does not support guaranteed execution interception/);

  assert.throws(
    () => broker.execute({ command: 'node -v', requireGuaranteedMediation: true }),
    (err) => {
      assert.ok(err instanceof ExecutionBrokerError);
      assert.match(err.message, /Execution blocked: Host environment does not support guaranteed execution interception/);
      return true;
    },
  );
});

test('ExecutionBroker honors contract forbidden destructive operations even with registered approval', () => {
  const broker = new ExecutionBroker({
    contract: mockContract({
      executionSafety: {
        resourceScope: 'project-only',
        destructiveOperations: 'forbidden',
        remoteMutation: 'forbidden',
      },
    }),
    runId: 'RUN-001',
  });

  const command = 'git reset --hard HEAD';
  broker.registerApproval({
    commandFingerprint: fingerprintCommand(command),
    destructiveOperations: true,
  });

  const evaluation = broker.evaluate({ command });
  assert.equal(evaluation.decision, DECISIONS.BLOCK);
  assert.match(evaluation.blockers.join('; '), /Development Contract forbids destructive operations/);

  assert.throws(
    () => broker.execute({ command }),
    (err) => {
      assert.ok(err instanceof ExecutionBrokerError);
      return true;
    },
  );
});

function authorityFixture(t, { policyOverrides = {}, commands, capabilities = {}, noPolicy = false } = {}) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-ea04-broker-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(rootDir, 'spec.md'), '# Spec\nApproved verification.\n');
  const command = 'node --version';
  const environment = 'github-ubuntu';
  const policy = { schemaVersion: '1.0.0', required: true, authorityId: 'trusted-ci', repository: 'example/project',
    commands: commands ?? [{ criterionId: 'AC-1', verificationClass: 'test', command, environment }], ...policyOverrides };
  const { contract, run } = prepareTaskRun({
    rootDir, projectId: 'project-broker', runId: 'run-broker',
    task: { id: 'TASK-BROKER', status: 'approved', objective: 'Verify approved behavior',
      risk: { level: 0 }, acceptanceCriteria: [{ id: 'AC-1', statement: 'Verify command', verificationType: ['test'] }],
      approvalPolicy: noPolicy ? {} : { executionEvidencePolicy: policy },
      executionSafety: { resourceScope: 'project-only', destructiveOperations: 'forbidden', remoteMutation: 'forbidden' } },
    authoritativeSources: [{ path: 'spec.md', kind: 'specification', authority: 'required' }],
    capabilities: { fileRead: true, fileWrite: true, shell: true, git: true, freshContext: true },
  });
  const broker = new ExecutionBroker({ contract, runId: run.runId, rootDir, capabilities });
  const input = { criterionId: 'AC-1', verificationClass: 'test', command, environment,
    commitSha: 'a'.repeat(40), treeSha: 'b'.repeat(40) };
  return { rootDir, contract, run, broker, input };
}
test('EA-04 broker prepares a contract-bound request without claiming execution or authenticity', t => {
  const { broker, input, run, contract } = authorityFixture(t);
  const request = broker.prepareVerificationExecution(input);
  assert.equal(request.kind, 'independent-execution-request');
  assert.equal(request.executionReceiptAuthenticated, false);
  assert.equal(request.runId, run.runId);
  assert.equal(request.runRevision, run.stateRevision);
  assert.equal(request.contractId, contract.contractId);
  assert.equal(request.commandFingerprint, digestExecutionOutput(input.command));
  assert.match(request.contractFingerprint, /^sha256:[a-f0-9]{64}$/);
  assert.equal(broker.getExecutionLog().length, 0);
  const local = broker.execute({ command: input.command });
  assert.equal(local.success, true);
  assert.equal(local.executionReceiptAuthenticated, false);
  assert.equal(broker.getExecutionLog()[0].executionReceiptAuthenticated, false);
});
test('EA-04 broker rejects unapproved command, whitespace substitution, class, environment and tree shape', t => {
  const { broker, input } = authorityFixture(t);
  for (const change of [{ command: 'node  --version' }, { command: 'npm test' }, { environment: 'windows' },
    { verificationClass: 'integration' }, { criterionId: 'AC-OTHER' }, { treeSha: 'invalid' }]) {
    assert.throws(() => broker.prepareVerificationExecution({ ...input, ...change }));
  }
});
test('EA-04 broker fails closed for missing, downgraded or duplicate command policy', t => {
  const missing = authorityFixture(t, { noPolicy: true });
  assert.throws(() => missing.broker.prepareVerificationExecution(missing.input), /policy is missing or invalid/);
  const downgraded = authorityFixture(t, { policyOverrides: { required: false } });
  assert.throws(() => downgraded.broker.prepareVerificationExecution(downgraded.input), /policy is missing or invalid/);
  const item = { criterionId: 'AC-1', verificationClass: 'test', command: 'node --version', environment: 'github-ubuntu' };
  const dup = authorityFixture(t, { commands: [item, item] });
  assert.throws(() => dup.broker.prepareVerificationExecution(dup.input), /not uniquely approved/);
});
test('EA-04 broker requires persisted matching run and current authoritative specification', t => {
  const { rootDir, contract, broker, input } = authorityFixture(t);
  const wrong = new ExecutionBroker({ contract, rootDir, runId: 'run-missing' });
  assert.throws(() => wrong.prepareVerificationExecution(input), /matching persisted contract and run/);
  fs.appendFileSync(path.join(rootDir, 'spec.md'), 'Changed specification.\n');
  assert.throws(() => broker.prepareVerificationExecution(input), /contract is stale/);
});
test('EA-04 broker rejects a dangerous command even if listed and rejects unsupported mediation', t => {
  const command = 'git reset --hard HEAD';
  const f = authorityFixture(t, { commands: [{ criterionId: 'AC-1', verificationClass: 'test', command, environment: 'github-ubuntu' }] });
  assert.throws(() => f.broker.prepareVerificationExecution({ ...f.input, command }), /blocked by execution safety/);
  const unsupported = authorityFixture(t, { capabilities: { guaranteedMediation: false } });
  assert.throws(() => unsupported.broker.prepareVerificationExecution(unsupported.input), /blocked by execution safety/);
});
