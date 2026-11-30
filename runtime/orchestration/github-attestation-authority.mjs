import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ExecutionReceiptError, digestExecutionOutput, executionReceiptSigningBytes, validateExecutionReceiptBindings } from './execution-receipt.mjs';

const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const workflowPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/;
const gitSha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const predicateType = 'https://slsa.dev/provenance/v1';
const issuer = 'https://token.actions.githubusercontent.com';
function fail(message) { throw new ExecutionReceiptError('GitHub attestation authority: ' + message); }

// This policy is independently pinned by the verification authority, NOT read
// from the tested repository or a submitted receipt.
function normalizedPolicy(policy) {
  if (!policy || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(policy.authorityId ?? '') ||
      !repoPattern.test(policy.repository ?? '') || !workflowPattern.test(policy.signerWorkflow ?? '') ||
      !gitSha.test(policy.signerDigest ?? '') || !gitSha.test(policy.sourceDigest ?? '') ||
      typeof policy.sourceRef !== 'string' || !/^refs\/(?:heads|tags|pull)\/[A-Za-z0-9_.\/-]+$/.test(policy.sourceRef) ||
      !/^sha256:[a-f0-9]{64}$/.test(policy.ghSha256 ?? '')) fail('invalid independently pinned policy');
  return Object.fromEntries(['authorityId','repository','signerWorkflow','signerDigest','sourceDigest','sourceRef','ghSha256'].map(key => [key, policy[key]]));
}
export function githubAttestationPolicyFingerprint(policy) {
  return digestExecutionOutput('DKF-GITHUB-ATTESTATION-POLICY-v1\n' + JSON.stringify(normalizedPolicy(policy)));
}

export function githubAttestationArguments(artifactPath, policy) {
  const p = normalizedPolicy(policy);
  if (typeof artifactPath !== 'string' || !path.isAbsolute(artifactPath)) fail('absolute artifact path required');
  return ['attestation','verify',artifactPath,'--repo',p.repository,
    '--signer-workflow',p.signerWorkflow,'--signer-digest',p.signerDigest,
    '--source-digest',p.sourceDigest,'--source-ref',p.sourceRef,
    '--deny-self-hosted-runners','--cert-oidc-issuer',issuer,
    '--predicate-type',predicateType,'--format','json','--hostname','github.com'];
}

// The signed subject must be exactly the canonical receipt bytes. Do not
// interpret a workflow-controlled predicate or a locally supplied PASS as proof.
export function validateGitHubAttestationOutput(output, receiptSha256) {
  if (typeof receiptSha256 !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(receiptSha256)) fail('invalid receipt digest');
  let records;
  try { records = JSON.parse(output); } catch { fail('invalid verifier output'); }
  if (!Array.isArray(records) || !records.length) fail('no verified attestation');
  const hex = receiptSha256.slice(7);
  const valid = records.some(record => {
    const v = record?.verificationResult;
    return v?.statement?.predicateType === predicateType &&
      Array.isArray(v.statement.subject) &&
      v.statement.subject.some(s => s?.digest?.sha256 === hex) &&
      v.signature?.certificate && Array.isArray(v.verifiedTimestamps) && v.verifiedTimestamps.length > 0;
  });
  if (!valid) fail('verified subject, signer certificate or trusted timestamp missing');
  return true;
}

// Run only inside the independent authority's trust boundary. Binary,
// directory, token and policy must be controlled by that authority. A local
// caller that controls these inputs must never be allowed to certify itself.
export function verifyGitHubAttestedExecutionReceipt({ payload, expected, policy, authorityDirectory,
  ghPath, token, stdout, stderr, now = Date.now() } = {}) {
  const p = normalizedPolicy(policy);
  if (expected?.authorityId !== p.authorityId || expected?.repository !== p.repository) fail('authority or repository binding mismatch');
  const bound = validateExecutionReceiptBindings({ payload, expected, stdout, stderr, now });
  if (typeof authorityDirectory !== 'string' || !path.isAbsolute(authorityDirectory) ||
      typeof ghPath !== 'string' || !path.isAbsolute(ghPath)) fail('explicit authority storage and verifier executable required');
  if (token !== undefined && (typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token))) fail('invalid authority credential');
  const rootStat = fs.lstatSync(authorityDirectory);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) fail('invalid authority storage');
  const root = fs.realpathSync(authorityDirectory);
  const exe = fs.realpathSync(ghPath);
  if (!fs.statSync(exe).isFile() || digestExecutionOutput(fs.readFileSync(exe)) !== p.ghSha256) fail('untrusted verifier executable');
  const temp = fs.mkdtempSync(path.join(root, 'attestation-'));
  try {
    const artifact = path.join(temp, 'execution-receipt.bin');
    fs.writeFileSync(artifact, executionReceiptSigningBytes(payload), { flag: 'wx', mode: 0o600 });
    const env = { GH_HOST: 'github.com', GH_CONFIG_DIR: temp, GH_PROMPT_DISABLED: '1',
      GH_NO_UPDATE_NOTIFIER: '1', GH_PAGER: 'cat', HOME: temp, USERPROFILE: temp,
      TMPDIR: temp, TEMP: temp, TMP: temp };
    if (token) env.GH_TOKEN = token;
    if (process.platform === 'win32' && process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    const result = spawnSync(exe, githubAttestationArguments(artifact, p), {
      cwd: root, env, shell: false, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    if (result.error || result.status !== 0 || result.signal) fail('cryptographic verifier failed');
    // Detect even accidental modification of the authority-created subject.
    if (digestExecutionOutput(fs.readFileSync(artifact)) !== bound.receiptSha256) fail('receipt changed during verification');
    validateGitHubAttestationOutput(result.stdout, bound.receiptSha256);
    return Object.freeze({ verified: true, ...bound, proofType: 'github-artifact-attestation' });
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
