import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import { digestExecutionOutput, executionReceiptSigningBytes, verifyExecutionReceipt } from '../runtime/orchestration/execution-receipt.mjs';

function fixture() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const now = Date.parse('2026-11-30T12:00:10.000Z');
  const stdout = 'all tests passed\n', stderr = '';
  const payload = {
    schemaVersion: '1.0.0', authorityId: 'ci-reviewer', executionId: 'execution-001',
    challenge: randomBytes(32).toString('hex'), repository: 'example/project', contractId: 'INC-001',
    runId: 'run-001', criterionId: 'AC-001', requirementId: 'REQ-001', verificationClass: 'unit-test',
    commandFingerprint: digestExecutionOutput('npm run test:unit'), commitSha: 'a'.repeat(40),
    treeSha: 'b'.repeat(40), environment: 'ubuntu-node22', startedAt: '2026-11-30T12:00:01.000Z',
    completedAt: '2026-11-30T12:00:08.000Z', exitCode: 0,
    stdoutSha256: digestExecutionOutput(stdout), stderrSha256: digestExecutionOutput(stderr),
  };
  const expected = { ...payload, notBefore: now - 10000, maxAgeMs: 60000 };
  const authority = { id: payload.authorityId, publicKey: publicKey.export({ type: 'spki', format: 'pem' }) };
  const signed = p => ({ payload: p, signature: sign(null, executionReceiptSigningBytes(p), privateKey).toString('base64') });
  return { payload, signed, args: { receipt: signed(payload), expected, authority, stdout, stderr, now } };
}
test('EA-04 receipt verifies independent-key signature and exact expected bindings', () => {
  const { args } = fixture();
  const result = verifyExecutionReceipt(args);
  assert.equal(result.verified, true);
  assert.match(result.receiptSha256, /^sha256:[a-f0-9]{64}$/);
});
test('EA-04 caller PASS flags and missing independent authority cannot authenticate execution', () => {
  const { args } = fixture();
  assert.throws(() => verifyExecutionReceipt({ ...args, receipt: { type: 'test', deterministicVerification: true, status: 'PASS' } }), /malformed/);
  assert.throws(() => verifyExecutionReceipt({ ...args, authority: undefined }), /Trusted authority/);
});
test('EA-04 wrong public key and tampered execution identifier are rejected', () => {
  const { args } = fixture();
  const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => verifyExecutionReceipt({ ...args, authority: { ...args.authority, publicKey: other } }), /signature verification failed/);
  assert.throws(() => verifyExecutionReceipt({ ...args, receipt: { ...args.receipt, payload: { ...args.receipt.payload, executionId: 'tampered' } } }), /signature verification failed/);
});
for (const [field, value] of Object.entries({ authorityId: 'other-authority', challenge: 'f'.repeat(64),
  repository: 'other/project', contractId: 'INC-002', runId: 'run-002', criterionId: 'AC-002',
  requirementId: 'REQ-002', verificationClass: 'integration-test', commandFingerprint: 'sha256:' + 'c'.repeat(64),
  commitSha: 'c'.repeat(40), treeSha: 'd'.repeat(40), environment: 'windows-node22' })) {
  test('EA-04 signed receipt cannot be reused across ' + field, () => {
    const { args, payload, signed } = fixture();
    assert.throws(() => verifyExecutionReceipt({ ...args, receipt: signed({ ...payload, [field]: value }) }), new RegExp('binding mismatch: ' + field));
  });
}
test('EA-04 signed failed execution, stale and future execution are rejected', () => {
  const { args, payload, signed } = fixture();
  assert.throws(() => verifyExecutionReceipt({ ...args, receipt: signed({ ...payload, exitCode: 1 }) }), /did not succeed/);
  assert.throws(() => verifyExecutionReceipt({ ...args, now: args.now + 61000 }), /Stale or future/);
  assert.throws(() => verifyExecutionReceipt({ ...args, now: args.now - 3000 }), /Stale or future/);
  assert.throws(() => verifyExecutionReceipt({ ...args, expected: { ...args.expected, notBefore: args.now - 2000 } }), /Stale or future/);
});
test('EA-04 missing output, altered output, malformed signature and extra payload fields fail closed', () => {
  const { args, payload } = fixture();
  assert.throws(() => verifyExecutionReceipt({ ...args, stdout: undefined }), /output bytes/);
  assert.throws(() => verifyExecutionReceipt({ ...args, stderr: 'changed' }), /digest mismatch/);
  assert.throws(() => verifyExecutionReceipt({ ...args, receipt: { ...args.receipt, signature: 'fake' } }), /signature encoding/);
  assert.throws(() => executionReceiptSigningBytes({ ...payload, extra: true }), /payload shape/);
});
