import { createHash, createPublicKey, verify } from 'node:crypto';

// Receipt verification is deliberately separate from agent evidence normalization.
// The caller must obtain expected bindings and the public key from an independently
// controlled authority policy, never from the receipt or agent-authored result.
export class ExecutionReceiptError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ExecutionReceiptError';
  }
}

const fields = Object.freeze([
  'schemaVersion', 'authorityId', 'executionId', 'challenge', 'repository',
  'contractId', 'runId', 'criterionId', 'requirementId', 'verificationClass',
  'commandFingerprint', 'commitSha', 'treeSha', 'environment',
  'startedAt', 'completedAt', 'exitCode', 'stdoutSha256', 'stderrSha256',
]);
const bindingFields = Object.freeze([
  'authorityId', 'challenge', 'repository', 'contractId', 'runId', 'criterionId',
  'requirementId', 'verificationClass', 'commandFingerprint', 'commitSha', 'treeSha', 'environment',
]);
const sha256Pattern = /^sha256:[a-f0-9]{64}$/;
const gitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function fail(message) { throw new ExecutionReceiptError(message); }
function object(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function timestamp(value, label) {
  if (typeof value !== 'string' || !timestampPattern.test(value)) fail('Invalid ' + label);
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) fail('Invalid ' + label);
  return time;
}
function validatePayload(payload) {
  if (!object(payload) || Object.keys(payload).length !== fields.length ||
      !fields.every(key => Object.hasOwn(payload, key))) fail('Invalid receipt payload shape');
  if (payload.schemaVersion !== '1.0.0') fail('Unsupported execution receipt version');
  for (const key of ['authorityId','executionId','contractId','runId','criterionId','verificationClass','environment']) {
    if (typeof payload[key] !== 'string' || !idPattern.test(payload[key])) fail('Invalid ' + key);
  }
  if (payload.requirementId !== null && (typeof payload.requirementId !== 'string' || !idPattern.test(payload.requirementId))) fail('Invalid requirementId');
  if (typeof payload.repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(payload.repository)) fail('Invalid repository');
  if (typeof payload.challenge !== 'string' || !/^[a-f0-9]{64}$/.test(payload.challenge)) fail('Invalid challenge');
  for (const key of ['commandFingerprint','stdoutSha256','stderrSha256']) {
    if (typeof payload[key] !== 'string' || !sha256Pattern.test(payload[key])) fail('Invalid ' + key);
  }
  for (const key of ['commitSha','treeSha']) {
    if (typeof payload[key] !== 'string' || !gitPattern.test(payload[key])) fail('Invalid ' + key);
  }
  if (!Number.isSafeInteger(payload.exitCode) || payload.exitCode < 0 || payload.exitCode > 255) fail('Invalid exitCode');
  const start = timestamp(payload.startedAt, 'startedAt');
  const end = timestamp(payload.completedAt, 'completedAt');
  if (end < start) fail('Receipt completion precedes execution');
  return { start, end };
}

export function digestExecutionOutput(bytes) {
  if (typeof bytes !== 'string' && !Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) fail('Execution output bytes are required');
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

// Fixed, domain-separated serialization. Unknown fields are rejected rather than
// silently excluded from the signed payload.
export function executionReceiptSigningBytes(payload) {
  validatePayload(payload);
  return Buffer.from('DKF-EXECUTION-RECEIPT-v1\n' + JSON.stringify(Object.fromEntries(fields.map(key => [key, payload[key]]))), 'utf8');
}

export function verifyExecutionReceipt({ receipt, expected, authority, stdout, stderr, now = Date.now() } = {}) {
  if (!object(receipt) || Object.keys(receipt).length !== 2 || !Object.hasOwn(receipt, 'payload') ||
      !Object.hasOwn(receipt, 'signature')) fail('Missing or malformed signed execution receipt');
  if (!object(expected) || !object(authority) || !bindingFields.every(key => Object.hasOwn(expected, key)) ||
      typeof authority.id !== 'string' || authority.id !== expected.authorityId || !authority.publicKey) {
    fail('Trusted authority and expected execution bindings are required');
  }
  const { payload, signature } = receipt;
  const bound = validateExecutionReceiptBindings({ payload, expected, stdout, stderr, now });
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) fail('Invalid receipt signature encoding');
  const sig = Buffer.from(signature, 'base64');
  if (sig.length !== 64 || sig.toString('base64') !== signature) fail('Invalid receipt signature encoding');
  let key;
  try { key = createPublicKey(authority.publicKey); } catch { fail('Invalid trusted public key'); }
  if (key.asymmetricKeyType !== 'ed25519') fail('Unsupported trusted public key type');
  if (!verify(null, executionReceiptSigningBytes(payload), key, sig)) fail('Execution receipt signature verification failed');
  // This verifies the signature and bindings only. The integration must ensure
  // that the expected challenge was issued once by trusted policy, and consumed
  // for exactly this execution; durable replay protection is not provided here.
  return Object.freeze({ verified: true, ...bound });
}

// Validate content bindings without asserting signature authenticity. This is
// also used by external attestation providers, which must verify their own
// cryptographic proof before returning a verified result.
export function validateExecutionReceiptBindings({ payload, expected, stdout, stderr, now = Date.now() } = {}) {
  if (!object(expected) || !bindingFields.every(key => Object.hasOwn(expected, key))) fail('Trusted execution bindings are required');
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expected.notBefore) ||
      !Number.isSafeInteger(expected.maxAgeMs) || expected.maxAgeMs <= 0 || expected.maxAgeMs > 86400000 ||
      expected.notBefore > now) fail('Invalid trusted execution time policy');
  const { start, end } = validatePayload(payload);
  for (const key of bindingFields) if (payload[key] !== expected[key]) fail('Execution receipt binding mismatch: ' + key);
  if (start < expected.notBefore || end > now || now - end > expected.maxAgeMs) fail('Stale or future execution receipt');
  if (payload.exitCode !== 0) fail('Execution did not succeed');
  if (payload.stdoutSha256 !== digestExecutionOutput(stdout) || payload.stderrSha256 !== digestExecutionOutput(stderr)) fail('Execution output digest mismatch');
  return Object.freeze({ authorityId: payload.authorityId, executionId: payload.executionId,
    receiptSha256: digestExecutionOutput(executionReceiptSigningBytes(payload)) });
}
