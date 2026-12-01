import fs from 'node:fs';
import path from 'node:path';
import { createPublicKey } from 'node:crypto';
import {
  ExecutionReceiptError,
  digestExecutionOutput,
} from './execution-receipt.mjs';
import { ExecutionChallengeLedger } from './execution-challenge-ledger.mjs';
import { githubAttestationPolicyFingerprint } from './github-attestation-authority.mjs';

export class ExecutionAuthorityError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'ExecutionAuthorityError';
    this.details = details;
  }
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const maxLifetimeMs = 86400000;

function fail(message, details = null) {
  throw new ExecutionAuthorityError(message, details);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function normalizeAuthorityEntry(entry) {
  if (!isPlainObject(entry)) fail('Trust policy authority entry must be an object');
  const id = typeof entry.id === 'string' && idPattern.test(entry.id) ? entry.id : null;
  if (!id) fail('Trust policy authority id is invalid');
  const kind = entry.kind ?? 'ed25519';
  if (!['ed25519', 'github-attestation'].includes(kind)) fail(`Unsupported trust policy authority kind: ${kind}`);
  if (typeof entry.ledgerDirectory !== 'string' || !path.isAbsolute(entry.ledgerDirectory)) {
    fail(`Authority ${id} requires an explicit absolute ledgerDirectory`);
  }
  const ledgerStat = (() => {
    try { return fs.lstatSync(entry.ledgerDirectory); }
    catch { fail(`Authority ${id} ledgerDirectory is missing or unreadable`); }
  })();
  if (!ledgerStat.isDirectory() || ledgerStat.isSymbolicLink()) {
    fail(`Authority ${id} ledgerDirectory must be a real directory`);
  }
  const ledgerDirectory = fs.realpathSync(entry.ledgerDirectory);

  let allowedRepositories = null;
  if (entry.allowedRepositories !== undefined) {
    if (!Array.isArray(entry.allowedRepositories) || entry.allowedRepositories.length === 0
        || !entry.allowedRepositories.every((r) => typeof r === 'string' && repoPattern.test(r))) {
      fail(`Authority ${id} allowedRepositories must be a non-empty list of owner/repo strings`);
    }
    allowedRepositories = Object.freeze([...new Set(entry.allowedRepositories)].sort());
  }

  const maxAgeMs = entry.maxAgeMs ?? 300000;
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0 || maxAgeMs > maxLifetimeMs) {
    fail(`Authority ${id} maxAgeMs is invalid`);
  }

  if (kind === 'ed25519') {
    if (typeof entry.publicKey !== 'string' || !entry.publicKey.trim()) {
      fail(`Authority ${id} requires a pinned Ed25519 publicKey`);
    }
    let key;
    try { key = createPublicKey(entry.publicKey); } catch { fail(`Authority ${id} publicKey is invalid`); }
    if (key.asymmetricKeyType !== 'ed25519') fail(`Authority ${id} publicKey must be Ed25519`);
    const keyFingerprint = digestExecutionOutput(key.export({ type: 'spki', format: 'der' }));
    return Object.freeze({
      id,
      kind,
      publicKey: entry.publicKey,
      keyFingerprint,
      ledgerDirectory,
      allowedRepositories,
      maxAgeMs,
    });
  }

  if (!isPlainObject(entry.policy) || entry.policy.authorityId !== id) {
    fail(`Authority ${id} requires a pinned github-attestation policy matching authorityId`);
  }
  if (typeof entry.ghPath !== 'string' || !path.isAbsolute(entry.ghPath)) {
    fail(`Authority ${id} requires an explicit absolute ghPath`);
  }
  const keyFingerprint = githubAttestationPolicyFingerprint(entry.policy);
  return Object.freeze({
    id,
    kind,
    policy: Object.freeze(structuredClone(entry.policy)),
    ghPath: entry.ghPath,
    keyFingerprint,
    ledgerDirectory,
    allowedRepositories,
    maxAgeMs,
  });
}

// Independently controlled trust policy MUST be loaded from an explicit
// absolute path outside agent-authored evidence. Symlinks are rejected.
export function loadExecutionTrustPolicy({ policyPath } = {}) {
  if (typeof policyPath !== 'string' || !path.isAbsolute(policyPath)) {
    fail('Explicit absolute execution trust policy path is required');
  }
  let stat;
  try { stat = fs.lstatSync(policyPath); } catch { fail('Execution trust policy file is missing or unreadable'); }
  if (!stat.isFile() || stat.isSymbolicLink()) fail('Execution trust policy must be a regular non-symlink file');
  let raw;
  try { raw = JSON.parse(fs.readFileSync(policyPath, 'utf8')); } catch { fail('Execution trust policy JSON is malformed'); }
  if (!isPlainObject(raw) || raw.schemaVersion !== '1.0.0' || !Array.isArray(raw.authorities) || raw.authorities.length === 0) {
    fail('Execution trust policy requires schemaVersion 1.0.0 and non-empty authorities');
  }
  const authorities = new Map();
  for (const entry of raw.authorities) {
    const normalized = normalizeAuthorityEntry(entry);
    if (authorities.has(normalized.id)) fail(`Duplicate authority in trust policy: ${normalized.id}`);
    authorities.set(normalized.id, normalized);
  }
  const canonical = [...authorities.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((a) => ({
      id: a.id,
      kind: a.kind,
      keyFingerprint: a.keyFingerprint,
      ledgerDirectory: a.ledgerDirectory,
      allowedRepositories: a.allowedRepositories,
      maxAgeMs: a.maxAgeMs,
    }));
  const policyFingerprint = digestExecutionOutput('DKF-EXECUTION-TRUST-POLICY-v1\n' + JSON.stringify(canonical));
  return Object.freeze({
    schemaVersion: '1.0.0',
    policyPath: fs.realpathSync(policyPath),
    policyFingerprint,
    authorities,
  });
}

// Host/operator-controlled trust policy resolution via environment variable.
// Never accepts workspace-relative paths or agent-authored inputs.
export function resolveHostTrustPolicyFromEnvironment({ env = process.env } = {}) {
  const policyPath = env?.DKF_EXECUTION_TRUST_POLICY_PATH;
  if (!policyPath) return null;
  return loadExecutionTrustPolicy({ policyPath });
}

function resolveTrustedAuthority(trustPolicy, authorityId, repository) {
  if (!trustPolicy || trustPolicy.schemaVersion !== '1.0.0' || !(trustPolicy.authorities instanceof Map)) {
    fail('Valid independently loaded execution trust policy is required');
  }
  const authority = trustPolicy.authorities.get(authorityId);
  if (!authority) fail(`Untrusted execution authority: ${authorityId}`);
  if (authority.allowedRepositories && !authority.allowedRepositories.includes(repository)) {
    fail(`Execution authority ${authorityId} is not authorized for repository ${repository}`);
  }
  return authority;
}

function serializeOutput(value) {
  if (typeof value === 'string') return value;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { encoding: 'base64', data: Buffer.from(value).toString('base64') };
  }
  fail('Execution output must be a string, Buffer, or Uint8Array');
}

function deserializeOutput(value) {
  if (typeof value === 'string') return value;
  if (isPlainObject(value) && value.encoding === 'base64' && typeof value.data === 'string') {
    return Buffer.from(value.data, 'base64');
  }
  fail('Serialized execution output is invalid');
}

// Mediates an independent execution request through an external authority
// transport, issuing a single-use challenge and consuming the verified receipt.
export async function executeAuthenticatedVerification({
  request,
  trustPolicy,
  transport,
  now = Date.now(),
  consumeNow = null,
} = {}) {
  if (!isPlainObject(request) || request.schemaVersion !== '1.0.0' || request.kind !== 'independent-execution-request') {
    fail('Valid independent-execution-request from ExecutionBroker is required');
  }
  if (typeof transport !== 'function') fail('Execution authority transport function is required');

  const authority = resolveTrustedAuthority(trustPolicy, request.authorityId, request.repository);
  const ledger = new ExecutionChallengeLedger({ authorityDirectory: authority.ledgerDirectory });
  const bindings = {
    repository: request.repository,
    contractId: request.contractId,
    runId: request.runId,
    criterionId: request.criterionId,
    requirementId: request.requirementId ?? null,
    verificationClass: request.verificationClass,
    commandFingerprint: request.commandFingerprint,
    commitSha: request.commitSha,
    treeSha: request.treeSha,
    environment: request.environment,
  };

  const issued = ledger.issue({
    bindings,
    authority,
    ttlMs: authority.maxAgeMs,
    now,
  });

  const response = await transport(Object.freeze({
    request: Object.freeze(structuredClone(request)),
    challenge: issued.expected.challenge,
    authorityId: authority.id,
    expiresAt: issued.expiresAt,
  }));

  if (!isPlainObject(response)) fail('Execution authority transport returned invalid response');
  // Never trust a transport-supplied clock for expiry/staleness checks.
  const verifyNow = Number.isSafeInteger(consumeNow) ? consumeNow : Math.max(now, Date.now());

  let consumed;
  try {
    if (authority.kind === 'ed25519') {
      consumed = ledger.consume({
        receipt: response.receipt,
        authority,
        stdout: response.stdout,
        stderr: response.stderr,
        now: verifyNow,
      });
    } else {
      consumed = ledger.consumeAttested({
        payload: response.payload,
        authority,
        ghPath: authority.ghPath,
        token: response.token,
        stdout: response.stdout,
        stderr: response.stderr,
        now: verifyNow,
      });
    }
  } catch (err) {
    if (err instanceof ExecutionReceiptError) fail(err.message);
    throw err;
  }

  return Object.freeze({
    schemaVersion: '1.0.0',
    kind: 'authenticated-execution-receipt',
    authorityId: authority.id,
    authorityKind: authority.kind,
    authorityPolicyFingerprint: authority.keyFingerprint,
    executionId: consumed.executionId,
    receiptSha256: consumed.receiptSha256,
    challenge: consumed.challenge,
    consumedAt: consumed.consumedAt,
    repository: request.repository,
    contractId: request.contractId,
    runId: request.runId,
    criterionId: request.criterionId,
    requirementId: request.requirementId ?? null,
    verificationClass: request.verificationClass,
    commandFingerprint: request.commandFingerprint,
    commitSha: request.commitSha,
    treeSha: request.treeSha,
    environment: request.environment,
    receipt: authority.kind === 'ed25519' ? structuredClone(response.receipt) : null,
    payload: authority.kind === 'github-attestation' ? structuredClone(response.payload) : null,
    stdout: serializeOutput(response.stdout),
    stderr: serializeOutput(response.stderr),
  });
}

// Deterministically re-verifies a persisted authenticated execution receipt
// against the independently controlled trust policy and authority ledger.
export function verifyAuthenticatedExecutionRecord({
  record,
  expected,
  trustPolicy,
} = {}) {
  if (!isPlainObject(record) || record.schemaVersion !== '1.0.0' || record.kind !== 'authenticated-execution-receipt') {
    fail('Invalid authenticated execution receipt record');
  }
  if (!isPlainObject(expected)) fail('Expected execution bindings are required');

  const authority = resolveTrustedAuthority(trustPolicy, expected.authorityId, expected.repository);
  if (record.authorityId !== authority.id || record.authorityKind !== authority.kind ||
      record.authorityPolicyFingerprint !== authority.keyFingerprint) {
    fail('Authenticated receipt authority metadata does not match trusted policy');
  }

  const ledger = new ExecutionChallengeLedger({ authorityDirectory: authority.ledgerDirectory });
  let verified;
  try {
    verified = ledger.verifyConsumed({
      receipt: record.receipt,
      payload: record.payload,
      authority,
      stdout: deserializeOutput(record.stdout),
      stderr: deserializeOutput(record.stderr),
    });
  } catch (err) {
    if (err instanceof ExecutionReceiptError) fail(err.message);
    throw err;
  }

  const checkFields = [
    'repository', 'contractId', 'runId', 'criterionId', 'requirementId',
    'verificationClass', 'commandFingerprint', 'environment',
  ];
  for (const field of checkFields) {
    if (verified.expected[field] !== expected[field] || record[field] !== expected[field]) {
      fail(`Authenticated receipt binding mismatch: ${field}`);
    }
  }
  if (expected.commitSha && (verified.expected.commitSha !== expected.commitSha || record.commitSha !== expected.commitSha)) {
    fail('Authenticated receipt binding mismatch: commitSha');
  }
  if (expected.treeSha && (verified.expected.treeSha !== expected.treeSha || record.treeSha !== expected.treeSha)) {
    fail('Authenticated receipt binding mismatch: treeSha');
  }
  if (record.executionId !== verified.executionId || record.receiptSha256 !== verified.receiptSha256) {
    fail('Authenticated receipt digest or executionId mismatch');
  }

  return Object.freeze({
    verified: true,
    authorityId: verified.authorityId,
    authorityKind: verified.authorityKind,
    executionId: verified.executionId,
    receiptSha256: verified.receiptSha256,
    commitSha: verified.expected.commitSha,
    treeSha: verified.expected.treeSha,
    consumedAt: verified.consumedAt,
  });
}
