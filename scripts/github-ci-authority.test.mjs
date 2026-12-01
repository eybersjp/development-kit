import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateGitHubCiObservation } from '../runtime/orchestration/github-ci-authority.mjs';

function fixture() {
  const requiredSteps = ['Check out repository', 'Verify exact candidate checkout', 'Validate exact release command'];
  const policy = { repository: 'example/project', workflowPath: '.github/workflows/ci.yml',
    workflowBlobSha: 'a'.repeat(40), commitSha: 'b'.repeat(40), treeSha: 'c'.repeat(40),
    workflowId: 10, runId: 20, runAttempt: 1, event: 'pull_request', headBranch: 'feature/assurance',
    orderedJobs: ['Ubuntu', 'Windows'].map(name => ({ name, requiredSteps })) };
  const run = { id: 20, run_attempt: 1, workflow_id: 10, path: policy.workflowPath,
    event: policy.event, head_branch: policy.headBranch, head_sha: policy.commitSha,
    status: 'completed', conclusion: 'success', repository: { full_name: policy.repository },
    head_repository: { full_name: policy.repository } };
  const commit = { sha: policy.commitSha, tree: { sha: policy.treeSha } };
  const workflow = { path: policy.workflowPath, sha: policy.workflowBlobSha, type: 'file' };
  const jobs = { total_count: 2, jobs: ['Ubuntu', 'Windows'].map((name, i) => ({
    id: i + 1, name, run_id: 20, run_attempt: 1, status: 'completed', conclusion: 'success',
    started_at: '2026-11-30T12:0' + (i * 2) + ':00Z', completed_at: '2026-11-30T12:0' + (i * 2 + 1) + ':00Z',
    steps: requiredSteps.map((name, j) => ({ name, number: j + 1, status: 'completed', conclusion: 'success' })),
  })) };
  return { policy, run, commit, workflow, jobs };
}
test('EA-04 GitHub authority validates ordered successful platform observation without claiming signed receipt', () => {
  const result = evaluateGitHubCiObservation(fixture());
  assert.equal(result.jobs.length, 2);
  assert.equal(result.executionReceiptAuthenticated, false);
});
for (const [name, mutate, message] of [
  ['wrong head', x => x.run.head_sha = 'd'.repeat(40), /run identity/],
  ['fork', x => x.run.head_repository.full_name = 'other/project', /run identity/],
  ['different attempt', x => x.run.run_attempt = 2, /run identity/],
  ['failed run', x => x.run.conclusion = 'failure', /run identity/],
  ['different workflow', x => x.workflow.sha = 'd'.repeat(40), /workflow blob/],
  ['different tree', x => x.commit.tree.sha = 'd'.repeat(40), /commit or tree/],
  ['omitted job', x => x.jobs.jobs.pop(), /job inventory/],
  ['failed job', x => x.jobs.jobs[0].conclusion = 'failure', /required job/],
  ['overlapping jobs', x => x.jobs.jobs[1].started_at = '2026-11-30T12:00:30Z', /ordering/],
  ['skipped checkout binding', x => x.jobs.jobs[0].steps[1].conclusion = 'skipped', /required step/],
  ['missing validation', x => x.jobs.jobs[1].steps.pop(), /required step/],
  ['duplicate step', x => x.jobs.jobs[0].steps.push(x.jobs.jobs[0].steps[1]), /required step/],
]) test('EA-04 GitHub authority rejects ' + name, () => {
  const value = fixture(); mutate(value); assert.throws(() => evaluateGitHubCiObservation(value), message);
});
test('EA-04 CI workflow explicitly checks out and verifies the candidate on both runners', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.equal((ci.match(/ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/g) ?? []).length, 2);
  assert.equal((ci.match(/name: Verify exact candidate checkout/g) ?? []).length, 2);
  assert.equal((ci.match(/persist-credentials: false/g) ?? []).length, 2);
  assert.match(ci, /needs: validate-linux/);
  assert.equal((ci.match(/git rev-parse 'HEAD\^\{tree\}'/g) ?? []).length, 2);
});
