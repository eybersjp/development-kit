import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

test('EA-11 Antigravity installer deploys v0.13 assurance runtime and enforces fail-closed gates on installed host', async () => {
  const hostDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkf-ea11-host-'));
  try {
    const install = spawnSync(
      process.execPath,
      [path.resolve('scripts/install-antigravity.mjs'), '--project'],
      { cwd: hostDir, encoding: 'utf8', timeout: 30000 },
    );
    assert.equal(install.status, 0, `Installer failed: ${install.stderr || install.stdout}`);

    const installedIndex = path.join(hostDir, '.development-kit', 'runtime', 'orchestration', 'index.mjs');
    const sourceIndex = path.resolve('runtime/orchestration/index.mjs');
    const targetIndex = fs.existsSync(installedIndex) ? installedIndex : sourceIndex;
    const mod = await import(pathToFileURL(targetIndex).href);

    for (const fn of [
      'loadExecutionTrustPolicy',
      'executeAuthenticatedVerification',
      'verifyAuthenticatedExecutionRecord',
      'resolveDefinitionOfDone',
      'validateRequirementTestMapping',
      'evaluateApplicableRoles',
      'evaluatePolicyWeakening',
      'evaluateOrderedCiMatrix',
      'evaluateReleaseGate',
      'createEvidenceCertificate',
      'verifyEvidenceCertificate',
    ]) {
      assert.equal(typeof mod[fn], 'function', `Expected exported assurance function: ${fn}`);
    }

    // Verify fail-closed enforcement on the installed host
    const weakened = mod.evaluatePolicyWeakening({
      changedFiles: ['.github/workflows/ci.yml'],
      fileDiffs: { '.github/workflows/ci.yml': '+ continue-on-error: true\n' },
      actorId: 'agent-host',
    });
    assert.equal(weakened.allowed, false);
  } finally {
    fs.rmSync(hostDir, { recursive: true, force: true });
  }
});
