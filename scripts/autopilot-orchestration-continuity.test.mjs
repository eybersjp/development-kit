import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareTaskRun, evaluateRun, createVerificationRecord } from '../runtime/orchestration/index.mjs';
import { getCurrentState, getStateDir, saveStateRevision } from '../runtime/autopilot/state-store.mjs';
import { createInitialState, calculateNextAction, recordResultState, migrateAssuranceState } from '../runtime/autopilot/transition-model.mjs';

import { enforceAutopilotOrchestrationGate } from '../runtime/autopilot/orchestration-result-gate.mjs';

test('legacy result remains compatible at non-protected stages before a Development Contract is bound', () => {
  const state = { currentStage: 'UNDERSTAND' };
  const result = { status: 'completed' };
  assert.deepEqual(enforceAutopilotOrchestrationGate(state, result), { legacy: true, enforced: false });
});

test('contract-aware state cannot omit orchestration evidence and downgrade to legacy mode', () => {
  const state = {
    currentStage: 'VERIFY',
    orchestration: {
      activeContractId: 'INC-TASK-001',
      activeRunId: 'run-001',
      sourceFingerprint: `sha256:${'a'.repeat(64)}`,
      verificationVerdict: 'PASS',
      acceptanceState: 'PENDING',
      requiredGates: [],
      completedGates: [],
    },
  };

  assert.throws(
    () => enforceAutopilotOrchestrationGate(state, { status: 'completed' }),
    /cannot omit orchestration evidence or downgrade to legacy mode/,
  );
});

 
// EA03-AC01/02/04: these must fail on the pre-fix implementation.
for (const stage of ['VERIFY', 'REVIEW', 'COMPLETE']) {
  test('EA-03 rejects fabricated completion at ' + stage, (t) => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-ea03-red-'));
    t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
    const state = createInitialState({}, rootDir);
    state.currentStage = stage;
    const orchestration = {
      activeContractId: 'INC-NONEXISTENT',
      activeRunId: 'run-nonexistent',
      sourceFingerprint: 'sha256:' + 'a'.repeat(64),
      verificationVerdict: 'PASS',
      acceptanceState: 'ACCEPTED',
      requiredGates: [],
      completedGates: [],
    };
    state.orchestration = structuredClone(orchestration);
    const before = structuredClone(state);
    assert.throws(() => enforceAutopilotOrchestrationGate(state, {
      status: 'completed', orchestration,
    }, rootDir));
    assert.deepEqual(state, before);
  });
  test('EA-03 direct transition rejects unbound completion at ' + stage, (t) => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-ea03-direct-'));
    t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
    const state = createInitialState({}, rootDir);
    state.currentStage = stage;
    state.activeAction = calculateNextAction(state);
    const before = structuredClone(state);
    assert.throws(() => recordResultState(state, {
      workflowId: state.workflowId,
      stateRevision: state.stateRevision,
      actionId: state.activeAction.actionId,
      status: 'completed',
    }, rootDir));
    assert.deepEqual(state, before);
  });
}

test('EA-03 configuration blockers are rejected before missing-evidence diagnostics', () => {
  const state = { currentStage: 'VERIFY' };
  const result = { status: 'completed', orchestration: {
    activeContractId: 'INC-NONEXISTENT', activeRunId: 'run-nonexistent',
    sourceFingerprint: 'sha256:' + 'a'.repeat(64),
    configurationReadiness: { gateState: 'WAITING_FOR_USER', blockingRequirements: ['CFG-001'] },
  } };
  const before = structuredClone(state);
  assert.throws(() => enforceAutopilotOrchestrationGate(state, result), /VERIFY stage cannot complete while configuration readiness gate is WAITING_FOR_USER/);
  assert.deepEqual(state, before);
});

function migrationFixture(t, taskOverrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-ea03-migrate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const legacy = createInitialState({}, root);
  delete legacy.assuranceVersion;
  legacy.currentStage = 'COMPLETE';
  legacy.workflowStatus = 'completed';
  legacy.completedStages = ['UNDERSTAND','DEFINE','DESIGN','PLAN','IMPLEMENT','VERIFY','REVIEW','SIMPLIFY','COMPLETE'];
  legacy.orchestration = null;
  fs.writeFileSync(path.join(root, 'spec.md'), '# Spec\nRequired behavior.\n');
  const { contract, run } = prepareTaskRun({
    rootDir: root, projectId: legacy.projectId, runId: 'run-migration',
    task: { id: 'TASK-MIGRATION', status: 'approved', objective: 'Reverify legacy work', risk: { level: 0 },
      acceptanceCriteria: [{ id: 'AC-MIGRATION', statement: 'Required behavior passes tests', verificationType: ['test'] }],
      requiredVerification: ['tests'], ...taskOverrides },
    authoritativeSources: [{ path: 'spec.md', kind: 'specification', authority: 'required' }],
    capabilities: { fileRead: true, fileWrite: true, shell: true, git: true, freshContext: true },
  });
  const input = { workflowId: legacy.workflowId, stateRevision: legacy.stateRevision, contractId: contract.contractId, runId: run.runId };
  const binding = { activeContractId: contract.contractId, activeRunId: run.runId, sourceFingerprint: contract.sourceFingerprint };
  const verify = () => evaluateRun({ run, contract, rootDir: root, verification: createVerificationRecord({
    contract, runId: run.runId, role: 'spec-verifier', sourceFingerprint: contract.sourceFingerprint,
    criteria: [{ id: 'AC-MIGRATION', status: 'PASS', evidence: [{ type: 'test', id: 'migration-tests' }] }],
  }) });
  return { root, legacy, input, binding, verify };
}

test('EA-03 migration preserves history, rewinds protected stages and requires fresh verification', t => {
  const { root, legacy, input, binding, verify } = migrationFixture(t);
  saveStateRevision(legacy, root);
  const historyPath = path.join(getStateDir(root), 'revision-000001.json');
  const history = fs.readFileSync(historyPath, 'utf8');
  const migrated = migrateAssuranceState(legacy, input, root);
  assert.equal(migrated.currentStage, 'VERIFY');
  assert.equal(migrated.workflowStatus, 'recovering');
  assert.equal(migrated.assuranceVersion, 1);
  assert.equal(migrated.stateRevision, 2);
  assert.deepEqual(migrated.completedStages, ['UNDERSTAND','DEFINE','DESIGN','PLAN','IMPLEMENT']);
  assert.deepEqual(migrated.assuranceMigration.invalidatedCompletedStages, ['VERIFY','REVIEW','SIMPLIFY','COMPLETE']);
  assert.equal(migrated.orchestration.acceptanceState, 'PENDING');
  saveStateRevision(migrated, root, { expectedState: legacy });
  assert.equal(fs.readFileSync(historyPath, 'utf8'), history);
  assert.equal(getCurrentState(root).stateRevision, 2);
  assert.throws(() => enforceAutopilotOrchestrationGate(migrated, { status: 'completed', orchestration: binding }, root));
  assert.equal(verify().acceptance.state, 'ACCEPTED');
  assert.equal(enforceAutopilotOrchestrationGate(migrated, { status: 'completed', orchestration: binding }, root).enforced, true);
  assert.throws(() => migrateAssuranceState(migrated, input, root), /already uses assurance/);
});

test('EA-03 migration rejects previously accepted runs and direct legacy completion', t => {
  const { root, legacy, input, binding, verify } = migrationFixture(t);
  assert.equal(verify().acceptance.state, 'ACCEPTED');
  const before = structuredClone(legacy);
  assert.throws(() => migrateAssuranceState(legacy, input, root), /fresh unverified run/);
  assert.throws(() => enforceAutopilotOrchestrationGate(legacy, { status: 'completed', orchestration: binding }, root), /Explicit legacy assurance migration required/);
  assert.deepEqual(legacy, before);
});

test('EA-03 migration CLI rejects stale revisions and unresolved approvals without modifying history', t => {
  const { root, legacy, input } = migrationFixture(t);
  saveStateRevision(legacy, root);
  const script = fileURLToPath(new URL('./autopilot.mjs', import.meta.url));
  const invoke = payload => spawnSync(process.execPath, [script, '--migrate-assurance', '--input-json=' + JSON.stringify(payload)], { cwd: root, encoding: 'utf8' });
  const stale = invoke({ ...input, stateRevision: 99 });
  assert.equal(stale.status, 1, stale.stderr);
  assert.equal(getCurrentState(root).stateRevision, 1);
  const blocked = { ...legacy, pendingApproval: { approvalId: 'pending' } };
  assert.throws(() => migrateAssuranceState(blocked, input, root), /Resolve pending decisions/);
  const success = invoke(input);
  assert.equal(success.status, 0, success.stdout + success.stderr);
  assert.equal(getCurrentState(root).assuranceVersion, 1);
  assert.equal(getCurrentState(root).currentStage, 'VERIFY');
  assert.equal(getCurrentState(root).stateRevision, 2);
  assert.equal(invoke(input).status, 1);
  assert.equal(getCurrentState(root).stateRevision, 2);
});

test('EA-03 review: VERIFY rejects missing mandatory verification class even when criterion verdict is PASS', t => {
  const { root, legacy, input, binding, verify } = migrationFixture(t, { requiredVerification: ['tests', 'browser'] });
  const migrated = migrateAssuranceState(legacy, input, root);
  const evaluated = verify();
  assert.equal(evaluated.acceptance.verificationVerdict, 'PASS');
  assert.equal(evaluated.acceptance.state, 'PENDING');
  assert.ok(evaluated.acceptance.pending.some(item => item.code === 'MISSING_REQUIRED_VERIFICATION' && item.verification === 'browser'));
  const before = structuredClone(migrated);
  assert.throws(() => enforceAutopilotOrchestrationGate(migrated, { status: 'completed', orchestration: binding }, root),
    /outstanding required verification/);
  assert.deepEqual(migrated, before);
});

test('EA-03 review: required configuration missing from registry cannot permit protected completion', t => {
  const { root, legacy, input, binding, verify } = migrationFixture(t, {
    configurationDependencies: [{ id: 'CFG-REQUIRED', name: 'REQUIRED_ENDPOINT', kind: 'public_config', required: true, requiredBy: 'runtime-verification' }],
  });
  const migrated = migrateAssuranceState(legacy, input, root);
  verify();
  const before = structuredClone(migrated);
  assert.throws(() => enforceAutopilotOrchestrationGate(migrated, { status: 'completed', orchestration: binding }, root),
    /Missing or mismatched required configuration dependency: CFG-REQUIRED/);
  assert.deepEqual(migrated, before);
});

test('EA-03 review: CLI rejects fabricated completion without changing persisted workflow revision', t => {
  const { root, legacy, input, binding } = migrationFixture(t);
  saveStateRevision(legacy, root);
  const migrated = migrateAssuranceState(legacy, input, root);
  migrated.workflowStatus = 'executing';
  migrated.activeAction = calculateNextAction(migrated);
  saveStateRevision(migrated, root, { expectedState: legacy });
  const before = getCurrentState(root);
  const script = fileURLToPath(new URL('./autopilot.mjs', import.meta.url));
  const result = { workflowId: migrated.workflowId, stateRevision: migrated.stateRevision,
    actionId: migrated.activeAction.actionId, status: 'completed',
    orchestration: { ...binding, verificationVerdict: 'PASS', acceptanceState: 'ACCEPTED' } };
  const response = spawnSync(process.execPath, [script, '--record-result', '--input-json=' + JSON.stringify(result)], { cwd: root, encoding: 'utf8' });
  assert.equal(response.status, 1, response.stdout + response.stderr);
  assert.deepEqual(getCurrentState(root), before);
});
