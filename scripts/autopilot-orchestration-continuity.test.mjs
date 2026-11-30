import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInitialState, calculateNextAction, recordResultState } from '../runtime/autopilot/transition-model.mjs';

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
