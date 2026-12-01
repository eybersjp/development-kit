import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  createVerificationRecord,
  evaluateRun,
  prepareTaskRun,
} from '../runtime/orchestration/index.mjs';
import { decideAcceptance } from '../runtime/orchestration/acceptance-engine.mjs';
import {
  AssuranceContextError,
  resolveAssuranceContext,
} from '../runtime/orchestration/assurance-context.mjs';
import { evaluateGitPolicyWeakening } from '../runtime/orchestration/policy-guard.mjs';
import { enforceAutopilotOrchestrationGate } from '../runtime/autopilot/orchestration-result-gate.mjs';
import { measureGitCandidate } from './verify-release-authorization.mjs';

function fixture(t, approvalPolicy = {}) {
  const rootDir = mkdtempSync(join(tmpdir(), 'dkf-assurance-'));
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  writeFileSync(join(rootDir, 'spec.md'), '# Specification\nThe check passes.\n');
  const { contract, run } = prepareTaskRun({
    rootDir,
    projectId: 'DKF-TEST',
    runId: 'run-regression',
    task: {
      id: 'TASK-REGRESSION',
      status: 'approved',
      objective: 'Verify a local fixture',
      risk: { level: 0 },
      acceptanceCriteria: [{
        id: 'AC-001', statement: 'The check passes', verificationType: ['test'],
      }],
      requiredVerification: ['tests'],
      approvalPolicy,
    },
    authoritativeSources: [{ path: 'spec.md', kind: 'specification', authority: 'required' }],
    capabilities: { fileRead: true, fileWrite: true, shell: true, git: true, freshContext: true },
  });
  const verification = createVerificationRecord({
    contract,
    runId: run.runId,
    role: 'spec-verifier',
    sourceFingerprint: contract.sourceFingerprint,
    criteria: [{ id: 'AC-001', status: 'PASS', evidence: [{ type: 'test', id: 'local-check' }] }],
  });
  return { rootDir, contract, run, verification };
}

function git(rootDir, ...args) {
  return execFileSync('git', [
    '-c', 'user.name=Regression Test',
    '-c', 'user.email=regression@example.invalid',
    '-c', 'commit.gpgsign=false',
    ...args,
  ], { cwd: rootDir, encoding: 'utf8' }).trim();
}

function commit(rootDir, file, content) {
  writeFileSync(join(rootDir, file), content);
  git(rootDir, 'add', '-f', '--', file);
  git(rootDir, 'commit', '-qm', 'Update regression fixture');
  return measureGitCandidate(rootDir);
}

test('ADV-05: assurance requires an execution evidence policy when both keys are omitted', t => {
  const input = fixture(t);
  for (const key of ['executionEvidencePolicy', 'requireAuthenticatedExecution']) {
    assert.equal(Object.hasOwn(input.contract.approvalPolicy, key), false);
  }
  assert.equal(decideAcceptance(input).state, 'ACCEPTED');
  const decision = decideAcceptance({ ...input, enforceAssurance: true });
  assert.equal(decision.state, 'BLOCKED');
  assert.ok(decision.blockers.some(({ code }) => code === 'MISSING_EXECUTION_EVIDENCE_POLICY'));
});

test('ADV-06: an authoritative diff detects a protected test skip despite an empty inventory', t => {
  const policyGuard = { baseRef: 'HEAD~1', headRef: 'HEAD', changedFiles: [] };
  const input = fixture(t, { policyGuard });
  const { rootDir } = input;
  git(rootDir, 'init', '-q');
  mkdirSync(join(rootDir, 'tests'));
  const file = 'tests/example.test.mjs';
  const body = "import test from 'node:test';\n";
  const check = "('fixture', () => {});\n";
  const base = commit(rootDir, file, `${body}test${check}`);
  const head = commit(rootDir, file, `${body}test.skip${check}`);
  const isSkip = blocker => blocker.code === 'TEST_SKIP_INTRODUCED' && blocker.file === file;
  const measured = evaluateGitPolicyWeakening({
    cwd: rootDir, baseRef: base.commitSha, headRef: head.commitSha,
  });
  assert.ok(measured.blockers.some(isSkip));
  const decision = decideAcceptance({ ...input, policyGuard, changedFiles: [] });
  assert.equal(decision.state, 'BLOCKED');
  assert.ok(decision.blockers.some(isSkip));
});

for (const variant of ['missing', 'stale']) {
  test(`ADV-09: COMPLETE rejects ${variant} release authorization after RELEASE`, t => {
    t.mock.method(process, 'cwd', process.cwd);
    const input = fixture(t);
    const { rootDir, contract, run } = input;
    git(rootDir, 'init', '-q');
    const previous = commit(rootDir, 'candidate.txt', 'previous\n');
    const current = commit(rootDir, 'candidate.txt', 'current\n');
    assert.notEqual(previous.commitSha, current.commitSha);
    assert.notEqual(previous.treeSha, current.treeSha);
    assert.equal(evaluateRun(input).acceptance.state, 'ACCEPTED');

    const orchestration = {
      activeContractId: contract.contractId,
      activeRunId: run.runId,
      sourceFingerprint: contract.sourceFingerprint,
    };
    const state = {
      schemaVersion: '1.0.0',
      assuranceVersion: 1,
      projectId: contract.projectId,
      currentStage: 'COMPLETE',
      completedStages: ['VERIFY', 'REVIEW', 'RELEASE'],
      orchestration: { ...orchestration },
    };
    const options = variant === 'missing' ? {} : {
      releaseAuthorization: {
        candidateCommitSha: previous.commitSha,
        candidateTreeSha: previous.treeSha,
      },
    };
    assert.throws(
      () => enforceAutopilotOrchestrationGate(
        state, { status: 'completed', orchestration }, rootDir, options,
      ),
      /release authorization|signed.*certificate|(?:commit|tree).*mismatch/i,
    );
  });
}

test('ADV-12: explicit Git state cannot override measured HEAD and tree', t => {
  const { rootDir } = fixture(t);
  git(rootDir, 'init', '-q');
  const measured = commit(rootDir, 'candidate.txt', 'current\n');
  const fabricated = { commitSha: '1'.repeat(40), treeSha: '2'.repeat(40) };
  assert.notEqual(measured.commitSha, fabricated.commitSha);
  assert.notEqual(measured.treeSha, fabricated.treeSha);
  assert.deepEqual(resolveAssuranceContext({ rootDir, env: {} }).expectedGitState, measured);

  let resolved;
  try {
    resolved = resolveAssuranceContext({
      rootDir, env: {}, explicit: { expectedGitState: fabricated },
    });
  } catch (error) {
    assert.ok(error instanceof AssuranceContextError);
    assert.match(error.message, /git|head|commit|tree/i);
    return;
  }
  assert.deepEqual(resolved.expectedGitState, measured);
});
