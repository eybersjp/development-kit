import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createPublicKey } from 'node:crypto';
import { ExecutionReceiptError, digestExecutionOutput, executionReceiptSigningBytes, verifyExecutionReceipt } from './execution-receipt.mjs';
import { githubAttestationPolicyFingerprint, verifyGitHubAttestedExecutionReceipt } from './github-attestation-authority.mjs';

// The authority service must supply a dedicated, durable directory outside the
// implementation agent's write permissions. A workspace-local ledger cannot
// defend against an actor who can delete, replace or roll back its files.
const bindingFields = Object.freeze([
  'repository','contractId','runId','criterionId','requirementId','verificationClass',
  'commandFingerprint','commitSha','treeSha','environment',
]);
const noncePattern = /^[a-f0-9]{64}$/;
const maxLifetimeMs = 86400000;

function fail(message) { throw new ExecutionReceiptError(message); }
function validTime(now) {
  if (!Number.isSafeInteger(now) || now < 0 || now > 8640000000000000 - maxLifetimeMs) fail('Invalid authority clock');
}
function authorityKind(authority) {
  const kind = authority?.kind ?? 'ed25519';
  if (!['ed25519', 'github-attestation'].includes(kind)) fail('Unsupported execution authority kind');
  return kind;
}
function keyFingerprint(authority) {
  if (authorityKind(authority) === 'github-attestation') {
    if (authority?.id !== authority.policy?.authorityId) fail('Trusted authority is required');
    return githubAttestationPolicyFingerprint(authority.policy);
  }
  if (!authority || typeof authority.id !== 'string' || !authority.publicKey) fail('Trusted authority is required');
  let key;
  try { key = createPublicKey(authority.publicKey); } catch { fail('Invalid trusted authority key'); }
  if (key.asymmetricKeyType !== 'ed25519') fail('Unsupported trusted authority key');
  return digestExecutionOutput(key.export({ type: 'spki', format: 'der' }));
}
function validateNonce(nonce) {
  if (typeof nonce !== 'string' || !noncePattern.test(nonce)) fail('Invalid execution challenge');
}
function readRecord(file, label) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) fail('Invalid ' + label);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') fail('Missing ' + label);
    fail('Unreadable or malformed ' + label);
  }
}

// Exclusive creation is the linearization point. A partial record after a crash
// is intentionally NOT reclaimed: the affected execution remains blocked.
function reserve(file, value, duplicateMessage) {
  let fd;
  try { fd = fs.openSync(file, 'wx', 0o600); }
  catch (err) {
    if (err.code === 'EEXIST') fail(duplicateMessage);
    throw err;
  }
  try {
    fs.writeFileSync(fd, JSON.stringify(value) + '\n', 'utf8');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  // On POSIX also sync directory metadata. Windows does not support opening
  // directories with the same fsync API; process restart is covered, but power
  // loss and hostile rollback require the external durable authority backend.
  if (process.platform !== 'win32') {
    const dirFd = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
  }
}
function directory(root, name) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('Invalid authority ledger directory');
  return dir;
}

export class ExecutionChallengeLedger {
  #root;
  #issued;
  #consumed;
  #executions;
  constructor({ authorityDirectory } = {}) {
    if (typeof authorityDirectory !== 'string' || !path.isAbsolute(authorityDirectory)) fail('Explicit absolute authority ledger directory required');
    // Do not create a new root implicitly: missing authority storage must
    // not silently look like a fresh ledger after a deployment or restart.
    const stat = fs.lstatSync(authorityDirectory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail('Invalid authority ledger root');
    this.#root = fs.realpathSync(authorityDirectory);
    this.#issued = directory(this.#root, 'issued');
    this.#consumed = directory(this.#root, 'consumed');
    this.#executions = directory(this.#root, 'executions');
  }

  issue({ bindings, authority, ttlMs = 300000, now = Date.now() } = {}) {
    validTime(now);
    if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > maxLifetimeMs) fail('Invalid execution challenge lifetime');
    if (!bindings || !bindingFields.every(key => Object.hasOwn(bindings, key))) fail('Complete trusted execution bindings required');
    const kind = authorityKind(authority);
    const fingerprint = keyFingerprint(authority);
    if (kind === 'github-attestation' && bindings.repository !== authority.policy.repository) fail('Execution authority repository mismatch');
    const challenge = randomBytes(32).toString('hex');
    const expected = {
      ...Object.fromEntries(bindingFields.map(key => [key, bindings[key]])),
      authorityId: authority.id, challenge, notBefore: now, maxAgeMs: ttlMs,
    };
    const date = new Date(now).toISOString();
    executionReceiptSigningBytes({
      schemaVersion: '1.0.0', ...Object.fromEntries(bindingFields.map(key => [key, expected[key]])),
      authorityId: authority.id, challenge, executionId: 'challenge-validation',
      startedAt: date, completedAt: date, exitCode: 0,
      stdoutSha256: digestExecutionOutput(''), stderrSha256: digestExecutionOutput(''),
    });
    const record = { schemaVersion: '1.0.0', expected, authorityKind: kind, authorityKeyFingerprint: fingerprint, expiresAt: now + ttlMs };
    reserve(path.join(this.#issued, challenge + '.json'), record, 'Execution challenge collision');
    return structuredClone(record);
  }

  #readIssued(nonce, authority, kind, now) {
    validTime(now);
    validateNonce(nonce);
    const issued = readRecord(path.join(this.#issued, nonce + '.json'), 'issued execution challenge');
    if (issued?.schemaVersion !== '1.0.0' || issued.expected?.challenge !== nonce ||
        !Number.isSafeInteger(issued.expiresAt) ||
        issued.expiresAt !== issued.expected.notBefore + issued.expected.maxAgeMs ||
        now >= issued.expiresAt) fail('Invalid or expired execution challenge');
    if ((issued.authorityKind ?? 'ed25519') !== kind || authorityKind(authority) !== kind) fail('Execution authority kind differs from issued challenge');
    if (issued.authorityKeyFingerprint !== keyFingerprint(authority)) fail('Execution authority key differs from issued challenge');
    return issued;
  }

  consume({ receipt, authority, stdout, stderr, now = Date.now() } = {}) {
    const nonce = receipt?.payload?.challenge;
    const issued = this.#readIssued(nonce, authority, 'ed25519', now);
    const result = verifyExecutionReceipt({ receipt, expected: issued.expected, authority, stdout, stderr, now });
    return this.#reserveVerified(nonce, result, now);
  }

  consumeAttested({ payload, authority, ghPath, token, stdout, stderr, now = Date.now() } = {}) {
    const nonce = payload?.challenge;
    const issued = this.#readIssued(nonce, authority, 'github-attestation', now);
    const result = verifyGitHubAttestedExecutionReceipt({ payload, expected: issued.expected, policy: authority.policy,
      authorityDirectory: this.#root, ghPath, token, stdout, stderr, now });
    return this.#reserveVerified(nonce, result, now);
  }

  #reserveVerified(nonce, result, now) {
    // One authority execution identifier may be consumed only once, even if
    // the signer issues a second receipt under a different challenge.
    const executionKey = digestExecutionOutput(JSON.stringify([result.authorityId, result.executionId])).slice(7);
    const record = {
      schemaVersion: '1.0.0', challenge: nonce, authorityId: result.authorityId,
      executionId: result.executionId, receiptSha256: result.receiptSha256,
      consumedAt: now,
    };
    reserve(path.join(this.#consumed, nonce + '.json'), record, 'Execution challenge already consumed');
    // Fail closed on crash between the two reservations: a challenge consumed
    // without its execution reservation cannot yield an accepted result.
    reserve(path.join(this.#executions, executionKey + '.json'), record, 'Execution identity already consumed');
    return Object.freeze({ ...result, challenge: nonce, consumedAt: now });
  }

  verifyConsumed({ receipt, payload, authority, stdout, stderr } = {}) {
    const kind = authorityKind(authority);
    const activePayload = kind === 'ed25519' ? receipt?.payload : payload;
    const nonce = activePayload?.challenge;
    validateNonce(nonce);
    const issued = readRecord(path.join(this.#issued, nonce + '.json'), 'issued execution challenge');
    const consumed = readRecord(path.join(this.#consumed, nonce + '.json'), 'consumed execution challenge');
    if (issued?.schemaVersion !== '1.0.0' || issued.expected?.challenge !== nonce ||
        !Number.isSafeInteger(issued.expiresAt) ||
        issued.expiresAt !== issued.expected.notBefore + issued.expected.maxAgeMs) {
      fail('Invalid issued execution challenge record');
    }
    if ((issued.authorityKind ?? 'ed25519') !== kind) fail('Execution authority kind differs from issued challenge');
    if (issued.authorityKeyFingerprint !== keyFingerprint(authority)) fail('Execution authority key differs from issued challenge');
    if (consumed?.schemaVersion !== '1.0.0' || consumed.challenge !== nonce ||
        !Number.isSafeInteger(consumed.consumedAt) || consumed.consumedAt < issued.expected.notBefore ||
        consumed.consumedAt >= issued.expiresAt) {
      fail('Invalid consumed execution challenge record');
    }
    const executionKey = digestExecutionOutput(JSON.stringify([consumed.authorityId, consumed.executionId])).slice(7);
    const execution = readRecord(path.join(this.#executions, executionKey + '.json'), 'consumed execution identity');
    if (execution?.schemaVersion !== '1.0.0' || execution.challenge !== nonce ||
        execution.authorityId !== consumed.authorityId || execution.executionId !== consumed.executionId ||
        execution.receiptSha256 !== consumed.receiptSha256 || execution.consumedAt !== consumed.consumedAt) {
      fail('Consumed execution identity record mismatch');
    }
    const bound = kind === 'ed25519'
      ? verifyExecutionReceipt({ receipt, expected: issued.expected, authority, stdout, stderr, now: consumed.consumedAt })
      : validateExecutionReceiptBindings({ payload, expected: issued.expected, stdout, stderr, now: consumed.consumedAt });
    if (bound.authorityId !== consumed.authorityId || bound.executionId !== consumed.executionId ||
        bound.receiptSha256 !== consumed.receiptSha256) {
      fail('Consumed execution receipt digest mismatch');
    }
    return Object.freeze({
      verified: true,
      ...bound,
      authorityKind: kind,
      authorityKeyFingerprint: issued.authorityKeyFingerprint,
      challenge: nonce,
      consumedAt: consumed.consumedAt,
      expected: structuredClone(issued.expected),
    });
  }
}
