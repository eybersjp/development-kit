import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, sign } from 'node:crypto';
import { ExecutionChallengeLedger } from '../runtime/orchestration/execution-challenge-ledger.mjs';
import { digestExecutionOutput, executionReceiptSigningBytes } from '../runtime/orchestration/execution-receipt.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-ea04-authority-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const authority = { id: 'trusted-ci', publicKey: publicKey.export({ type: 'spki', format: 'pem' }) };
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  const stdout = 'tests passed\n', stderr = '';
  const bindings = { repository: 'example/project', contractId: 'INC-001', runId: 'run-001',
    criterionId: 'AC-001', requirementId: 'REQ-001', verificationClass: 'unit-test',
    commandFingerprint: digestExecutionOutput('npm run test:unit'), commitSha: 'a'.repeat(40),
    treeSha: 'b'.repeat(40), environment: 'ubuntu-node22' };
  const open = () => new ExecutionChallengeLedger({ authorityDirectory: dir });
  const ledger = open();
  const issue = () => ledger.issue({ bindings, authority, now, ttlMs: 10000 });
  const signed = (issued, overrides = {}) => {
    const { notBefore, maxAgeMs, ...expected } = issued.expected;
    const payload = { schemaVersion: '1.0.0', ...expected, executionId: 'exec-001',
      startedAt: new Date(now + 1000).toISOString(), completedAt: new Date(now + 2000).toISOString(),
      exitCode: 0, stdoutSha256: digestExecutionOutput(stdout), stderrSha256: digestExecutionOutput(stderr), ...overrides };
    return { payload, signature: sign(null, executionReceiptSigningBytes(payload), privateKey).toString('base64') };
  };
  const consume = (receipt, overrides = {}, instance = ledger) => instance.consume({ receipt, authority, stdout, stderr, now: now + 3000, ...overrides });
  return { dir, now, authority, ledger, open, issue, signed, consume };
}

test('EA-04 ledger issues distinct challenges and rejects replay across ledger reopen', t => {
  const f = fixture(t);
  const a = f.issue(), b = f.issue();
  assert.notEqual(a.expected.challenge, b.expected.challenge);
  const receipt = f.signed(a);
  assert.equal(f.consume(receipt).verified, true);
  assert.throws(() => f.consume(receipt, {}, f.open()), /challenge already consumed/);
});
test('EA-04 ledger rejects same authority execution ID across two challenges', t => {
  const f = fixture(t);
  assert.equal(f.consume(f.signed(f.issue())).verified, true);
  const other = f.signed(f.issue());
  assert.throws(() => f.consume(other, {}, f.open()), /identity already consumed/);
  assert.throws(() => f.consume(other), /challenge already consumed/);
});
test('EA-04 ledger rejects unissued and expired challenges', t => {
  const f = fixture(t);
  const a = f.issue();
  const unissued = f.signed(a, { challenge: '0'.repeat(64) });
  assert.throws(() => f.consume(unissued), /Missing issued execution challenge/);
  assert.throws(() => f.consume(f.signed(a), { now: f.now + 10000 }), /expired execution challenge/);
});
test('EA-04 ledger binds authority key at issuance and does not burn invalid signatures', t => {
  const f = fixture(t);
  const receipt = f.signed(f.issue());
  const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => f.consume(receipt, { authority: { ...f.authority, publicKey: other } }), /differs from issued challenge/);
  assert.throws(() => f.consume({ ...receipt, signature: 'fake' }), /signature encoding/);
  assert.equal(f.consume(receipt).verified, true);
});
test('EA-04 ledger refuses a partial consumed record rather than recovering to unconsumed', t => {
  const f = fixture(t);
  const issued = f.issue();
  fs.writeFileSync(path.join(f.dir, 'consumed', issued.expected.challenge + '.json'), '{broken');
  assert.throws(() => f.consume(f.signed(issued), {}, f.open()), /challenge already consumed/);
});
test('EA-04 ledger rejects corrupted issue record and missing authority storage', t => {
  const f = fixture(t);
  const a = f.issue();
  fs.writeFileSync(path.join(f.dir, 'issued', a.expected.challenge + '.json'), '{broken');
  assert.throws(() => f.consume(f.signed(a)), /Unreadable or malformed issued execution challenge/);
  assert.throws(() => new ExecutionChallengeLedger({ authorityDirectory: path.join(f.dir, 'missing') }));
  assert.throws(() => new ExecutionChallengeLedger(), /Explicit absolute/);
});
test('EA-04 ledger rejects wrong run and wrong tree without consuming the legitimate challenge', t => {
  const f = fixture(t);
  const a = f.issue();
  assert.throws(() => f.consume(f.signed(a, { runId: 'run-002' })), /binding mismatch: runId/);
  assert.throws(() => f.consume(f.signed(a, { treeSha: 'c'.repeat(40) })), /binding mismatch: treeSha/);
  assert.equal(f.consume(f.signed(a)).verified, true);
});
