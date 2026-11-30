import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { verifyReleaseAuthorizationFile } from './verify-release-authorization.mjs';

test('RB-02 verifyReleaseAuthorizationFile recomputes release gate and rejects caller-authored AUTHORIZED flag or wrong commit', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkf-rb02-'));
  try {
    const commitSha = 'a'.repeat(40);
    const treeSha = 'b'.repeat(40);
    const forgedPath = path.join(dir, 'forged.json');
    fs.writeFileSync(forgedPath, JSON.stringify({
      verdict: 'AUTHORIZED',
      authorized: true,
      acceptanceState: 'ACCEPTED',
      ciMatrix: { passed: true },
      stagingSmoke: { status: 'PASS', commitSha: 'c'.repeat(40), treeSha, environment: 'staging' },
      productionConfig: { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false },
      rollbackPlan: { verified: true, previousVersion: '0.12.1', procedure: 'revert', maxRollbackMinutes: 5 },
      ownerApproval: { approved: true, approverId: 'owner-jp', commitSha, treeSha },
    }), 'utf8');

    assert.throws(
      () => verifyReleaseAuthorizationFile({ evidencePath: forgedPath, expectedCommitSha: commitSha, expectedTreeSha: treeSha }),
      /STAGING_SMOKE_FAILED_OR_STALE/,
    );

    const validPath = path.join(dir, 'valid.json');
    fs.writeFileSync(validPath, JSON.stringify({
      acceptanceState: 'ACCEPTED',
      ciMatrix: { passed: true },
      stagingSmoke: { status: 'PASS', commitSha, treeSha, environment: 'staging' },
      productionConfig: { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false },
      rollbackPlan: { verified: true, previousVersion: '0.12.1', procedure: 'revert', maxRollbackMinutes: 5 },
      ownerApproval: { approved: true, approverId: 'owner-jp', commitSha, treeSha },
    }), 'utf8');

    const gate = verifyReleaseAuthorizationFile({ evidencePath: validPath, expectedCommitSha: commitSha, expectedTreeSha: treeSha });
    assert.equal(gate.verdict, 'AUTHORIZED');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
