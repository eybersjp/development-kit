import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';

import { createEvidenceCertificate, signEvidenceCertificate } from '../runtime/orchestration/index.mjs';
import { verifyReleaseAuthorizationFile } from './verify-release-authorization.mjs';

test('verifyReleaseAuthorizationFile requires Ed25519 signedCertificate and ciMatrixInput and rejects forged unsigned JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkf-rb02-'));
  try {
    const commitSha = 'a'.repeat(40);
    const treeSha = 'b'.repeat(40);
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const authority = { id: 'release-auth-1', publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() };

    const ciMatrixInput = {
      linuxRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-11-30T10:00:00.000Z', completedAt: '2026-11-30T10:01:00.000Z' },
      windowsRun: { status: 'completed', conclusion: 'success', commitSha, treeSha, startedAt: '2026-11-30T10:01:05.000Z', completedAt: '2026-11-30T10:03:00.000Z' },
    };

    // Unsigned forged JSON with internally consistent PASS/AUTHORIZED fields must be rejected
    const forgedPath = path.join(dir, 'forged.json');
    fs.writeFileSync(forgedPath, JSON.stringify({
      verdict: 'AUTHORIZED',
      authorized: true,
      acceptanceState: 'ACCEPTED',
      ciMatrix: { passed: true },
      ciMatrixInput,
      stagingSmoke: { status: 'PASS', commitSha, treeSha, environment: 'staging' },
      productionConfig: { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false },
      rollbackPlan: { verified: true, previousVersion: '0.12.1', procedure: 'revert', maxRollbackMinutes: 5 },
      ownerApproval: { approved: true, approverId: 'owner-jp', commitSha, treeSha },
    }), 'utf8');

    assert.throws(
      () => verifyReleaseAuthorizationFile({ evidencePath: forgedPath, expectedCommitSha: commitSha, expectedTreeSha: treeSha, authority }),
      /Authenticated Ed25519 signedCertificate/,
    );

    // Valid Ed25519-signed certificate + valid ciMatrixInput succeeds
    const stagingSmoke = { status: 'PASS', commitSha, treeSha, environment: 'staging' };
    const productionConfig = { ready: true, unresolvedReleaseRequirements: 0, secretsExposed: false };
    const rollbackPlan = { verified: true, previousVersion: '0.12.1', procedure: 'revert', maxRollbackMinutes: 5 };
    const ownerApproval = { approved: true, approverId: 'owner-jp', commitSha, treeSha };
    const cert = createEvidenceCertificate({
      repository: 'eybersjp/development-kit',
      commitSha,
      treeSha,
      contractId: 'INC-REL',
      runId: 'RUN-REL',
      acceptanceState: 'ACCEPTED',
      ciMatrix: { passed: true, blockers: [] },
      releaseGate: { verdict: 'AUTHORIZED', blockers: [] },
      releaseEvidence: { ownerApproval, stagingSmoke, productionConfig, rollbackPlan },
    });
    const signedCertificate = signEvidenceCertificate({ certificate: cert, privateKey, authorityId: 'release-auth-1' });
    const validPath = path.join(dir, 'valid.json');
    fs.writeFileSync(validPath, JSON.stringify({
      signedCertificate,
      acceptanceState: 'ACCEPTED',
      ciMatrixInput,
      stagingSmoke,
      productionConfig,
      rollbackPlan,
      ownerApproval,
    }), 'utf8');

    const gate = verifyReleaseAuthorizationFile({ evidencePath: validPath, expectedCommitSha: commitSha, expectedTreeSha: treeSha, authority });
    assert.equal(gate.verdict, 'AUTHORIZED');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
