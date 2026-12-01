import { ExecutionReceiptError } from './execution-receipt.mjs';

const gitSha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const workflowPattern = /^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/;
function fail(message) { throw new ExecutionReceiptError('GitHub CI authority: ' + message); }
function positive(value) { return Number.isSafeInteger(value) && value > 0; }
function date(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(time)) fail('missing or invalid job timestamp');
  return time;
}
function validatePolicy(policy) {
  if (!policy || !repoPattern.test(policy.repository ?? '') ||
      !workflowPattern.test(policy.workflowPath ?? '') ||
      !gitSha.test(policy.workflowBlobSha ?? '') || !gitSha.test(policy.commitSha ?? '') ||
      !gitSha.test(policy.treeSha ?? '') || !positive(policy.workflowId) ||
      !positive(policy.runId) || !positive(policy.runAttempt) ||
      !['push','pull_request','workflow_dispatch'].includes(policy.event) ||
      typeof policy.headBranch !== 'string' || !policy.headBranch ||
      !Array.isArray(policy.orderedJobs) || policy.orderedJobs.length === 0) fail('invalid trusted policy');
  const seen = new Set();
  for (const job of policy.orderedJobs) {
    if (!job || typeof job.name !== 'string' || !job.name || seen.has(job.name) ||
        !Array.isArray(job.requiredSteps) || !job.requiredSteps.includes('Verify exact candidate checkout') ||
        job.requiredSteps.some(step => typeof step !== 'string' || !step) ||
        new Set(job.requiredSteps).size !== job.requiredSteps.length) fail('invalid required job policy');
    seen.add(job.name);
  }
}

// Pure validator for API snapshots. This function alone authenticates nothing:
// production observations must come through the fixed-origin HTTPS reader.
export function evaluateGitHubCiObservation({ policy, run, commit, workflow, jobs } = {}) {
  validatePolicy(policy);
  if (!run || run.id !== policy.runId || run.run_attempt !== policy.runAttempt ||
      run.workflow_id !== policy.workflowId || run.path !== policy.workflowPath ||
      run.event !== policy.event || run.head_branch !== policy.headBranch ||
      run.repository?.full_name !== policy.repository || run.head_repository?.full_name !== policy.repository ||
      run.head_sha !== policy.commitSha || run.status !== 'completed' || run.conclusion !== 'success') fail('run identity or result mismatch');
  if (commit?.sha !== policy.commitSha || commit.tree?.sha !== policy.treeSha) fail('commit or tree mismatch');
  if (workflow?.path !== policy.workflowPath || workflow.sha !== policy.workflowBlobSha || workflow.type !== 'file') fail('workflow blob mismatch');
  if (!Array.isArray(jobs?.jobs) || jobs.total_count !== jobs.jobs.length ||
      jobs.jobs.length !== policy.orderedJobs.length) fail('job inventory missing or unexpected');
  const results = [];
  const ids = new Set();
  let previousEnd = -Infinity;
  for (const required of policy.orderedJobs) {
    const matches = jobs.jobs.filter(job => job.name === required.name);
    if (matches.length !== 1) fail('required job missing or duplicated: ' + required.name);
    const job = matches[0];
    if (!positive(job.id) || ids.has(job.id) || job.run_id !== policy.runId ||
        job.run_attempt !== policy.runAttempt || job.status !== 'completed' || job.conclusion !== 'success') fail('required job failed or mismatched: ' + required.name);
    ids.add(job.id);
    const start = date(job.started_at), end = date(job.completed_at);
    if (end < start || start < previousEnd) fail('required job ordering mismatch: ' + required.name);
    previousEnd = end;
    if (!Array.isArray(job.steps)) fail('missing job step inventory');
    let previousStep = 0;
    for (const stepName of required.requiredSteps) {
      const steps = job.steps.filter(step => step.name === stepName);
      if (steps.length !== 1 || steps[0].status !== 'completed' || steps[0].conclusion !== 'success' ||
          !positive(steps[0].number) || steps[0].number <= previousStep) fail('required step failed, missing or unordered: ' + stepName);
      previousStep = steps[0].number;
    }
    results.push({ id: job.id, name: job.name, startedAt: job.started_at, completedAt: job.completed_at,
      requiredSteps: [...required.requiredSteps] });
  }
  return { schemaVersion: '1.0.0', kind: 'github-ci-observation', repository: policy.repository,
    runId: policy.runId, runAttempt: policy.runAttempt, workflowId: policy.workflowId,
    workflowBlobSha: policy.workflowBlobSha, commitSha: policy.commitSha, treeSha: policy.treeSha, jobs: results,
    // A platform observation is not a signed per-command execution receipt.
    executionReceiptAuthenticated: false };
}

// Execute in the separately controlled authority, never in an agent-controlled
// process. The policy and optional token must come from that authority.
// No arbitrary host, redirect or supplied network transport is accepted.
export async function readGitHubCiObservation({ policy, token } = {}) {
  validatePolicy(policy);
  if (token !== undefined && (typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token))) fail('invalid authority credential');
  const root = 'https://api.github.com/repos/' + policy.repository;
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = 'Bearer ' + token;
  async function read(endpoint) {
    const response = await fetch(root + endpoint, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) fail('GitHub API returned HTTP ' + response.status);
    return response.json();
  }
  const [run, commit, workflow, jobs] = await Promise.all([
    read('/actions/runs/' + policy.runId),
    read('/git/commits/' + policy.commitSha),
    read('/contents/' + policy.workflowPath + '?ref=' + policy.commitSha),
    read('/actions/runs/' + policy.runId + '/attempts/' + policy.runAttempt + '/jobs?per_page=100'),
  ]);
  return { ...evaluateGitHubCiObservation({ policy, run, commit, workflow, jobs }),
    observedAt: new Date().toISOString(), source: 'https://api.github.com' };
}
