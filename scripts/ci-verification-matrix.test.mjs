import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateOrderedCiMatrix } from '../runtime/orchestration/index.mjs';

const commitSha = 'a'.repeat(40);
const treeSha = 'b'.repeat(40);

test('EA-07 passes ordered Linux-then-Windows CI with coverage and applicable checks', () => {
  const res = evaluateOrderedCiMatrix({
    expectedCommitSha: commitSha,
    expectedTreeSha: treeSha,
    linuxRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-11-30T10:00:00.000Z', completedAt: '2026-11-30T10:01:00.000Z' },
    windowsRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-11-30T10:01:05.000Z', completedAt: '2026-11-30T10:03:00.000Z' },
    coverage: { line: 88, criticalBranch: 94 },
    requireCoverage: true,
    requiredChecks: ['security', 'mutation', 'browser', 'api', 'database'],
    checkResults: {
      security: { status: 'PASS' },
      mutation: { status: 'PASS' },
      browser: { status: 'PASS' },
      api: { status: 'PASS' },
      database: { status: 'PASS' },
    },
  });
  assert.equal(res.passed, true);
  assert.deepEqual(res.blockers, []);
});

test('EA-07 fails closed on out-of-order Windows start, low coverage, wrong tree, and failed checks', () => {
  const res = evaluateOrderedCiMatrix({
    expectedCommitSha: commitSha,
    expectedTreeSha: treeSha,
    linuxRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-11-30T10:00:00.000Z', completedAt: '2026-11-30T10:02:00.000Z' },
    windowsRun: { status: 'completed', conclusion: 'success', commitSha, treeSha: 'c'.repeat(40), startedAt: '2026-11-30T10:01:00.000Z', completedAt: '2026-11-30T10:03:00.000Z' },
    coverage: { line: 72, criticalBranch: 85 },
    requireCoverage: true,
    requiredChecks: ['security', 'browser'],
    checkResults: { security: { status: 'FAIL' } },
  });
  assert.equal(res.passed, false);
  assert.ok(res.blockers.some((b) => b.code === 'CI_ORDERING_VIOLATION'));
  assert.ok(res.blockers.some((b) => b.code === 'CI_COMMIT_OR_TREE_MISMATCH' && b.os === 'windows'));
  assert.ok(res.blockers.some((b) => b.code === 'LINE_COVERAGE_BELOW_THRESHOLD'));
  assert.ok(res.blockers.some((b) => b.code === 'CRITICAL_BRANCH_COVERAGE_BELOW_THRESHOLD'));
  assert.ok(res.blockers.some((b) => b.code === 'FAILED_APPLICABLE_CHECK' && b.check === 'security'));
  assert.ok(res.blockers.some((b) => b.code === 'MISSING_APPLICABLE_CHECK' && b.check === 'browser'));
});
