import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { digestExecutionOutput } from '../runtime/orchestration/execution-receipt.mjs';
import { ExecutionChallengeLedger } from '../runtime/orchestration/execution-challenge-ledger.mjs';
import { githubAttestationArguments, githubAttestationPolicyFingerprint, validateGitHubAttestationOutput, verifyGitHubAttestedExecutionReceipt } from '../runtime/orchestration/github-attestation-authority.mjs';

const predicateType = 'https://slsa.dev/provenance/v1';
const executable = fs.realpathSync(process.execPath);
const executableDigest = digestExecutionOutput(fs.readFileSync(executable));
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-ea04-attestation-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const now = Date.parse('2026-11-30T12:00:00.000Z');
  const policy = { authorityId: 'trusted-github', repository: 'example/project',
    signerWorkflow: 'example/trusted/.github/workflows/verify.yml', signerDigest: 'a'.repeat(40),
    sourceDigest: 'b'.repeat(40), sourceRef: 'refs/heads/main', ghSha256: executableDigest };
  const authority = { id: policy.authorityId, kind: 'github-attestation', policy };
  const bindings = { repository: policy.repository, contractId: 'INC-001', runId: 'run-001',
    criterionId: 'AC-001', requirementId: 'REQ-001', verificationClass: 'unit-test',
    commandFingerprint: digestExecutionOutput('npm run test:unit'), commitSha: 'c'.repeat(40),
    treeSha: 'd'.repeat(40), environment: 'ubuntu-node22' };
  const ledger = new ExecutionChallengeLedger({ authorityDirectory: dir });
  const issued = ledger.issue({ bindings, authority, now, ttlMs: 30000 });
  const { notBefore, maxAgeMs, ...expected } = issued.expected;
  const stdout = 'test output', stderr = '';
  const payload = { schemaVersion: '1.0.0', ...expected, executionId: 'exec-001',
    startedAt: new Date(now + 1000).toISOString(), completedAt: new Date(now + 2000).toISOString(),
    exitCode: 0, stdoutSha256: digestExecutionOutput(stdout), stderrSha256: digestExecutionOutput(stderr) };
  // A deliberately fake executable fixture. It proves invocation and local
  // validation behaviour ONLY; it is not a real GitHub signature.
  const fake = path.join(dir, 'attestation');
  fs.writeFileSync(fake, "const fs=require('node:fs');const crypto=require('node:crypto');const args=process.argv.slice(2);if(args[0]!=='verify'||!args.includes('--deny-self-hosted-runners')||!args.includes('--signer-digest')||!args.includes('--source-digest')||!args.includes('--source-ref'))process.exit(2);const hash=crypto.createHash('sha256').update(fs.readFileSync(args[1])).digest('hex');process.stdout.write(JSON.stringify([{verificationResult:{statement:{predicateType:'https://slsa.dev/provenance/v1',subject:[{digest:{sha256:hash}}]},signature:{certificate:{}},verifiedTimestamps:[{}]}}]));");
  const args = { payload, expected: issued.expected, policy, authorityDirectory: dir, ghPath: executable,
    stdout, stderr, now: now + 3000 };
  const consume = (overrides = {}, instance = ledger) => instance.consumeAttested({
    payload, authority, ghPath: executable, stdout, stderr, now: now + 3000, ...overrides });
  return { dir, now, policy, authority, ledger, payload, args, consume, fake };
}
test('EA-04 keyless authority policy pins signer, source, runner and predicate', t => {
  const f = fixture(t);
  const args = githubAttestationArguments(path.join(f.dir,'receipt.bin'), f.policy);
  assert.ok(args.includes('--deny-self-hosted-runners'));
  for (const [flag,value] of [['--signer-workflow',f.policy.signerWorkflow],['--signer-digest',f.policy.signerDigest],
    ['--source-digest',f.policy.sourceDigest],['--source-ref',f.policy.sourceRef],['--predicate-type',predicateType],
    ['--hostname','github.com']]) assert.equal(args[args.indexOf(flag)+1],value);
  assert.notEqual(githubAttestationPolicyFingerprint(f.policy), githubAttestationPolicyFingerprint({...f.policy,signerDigest:'e'.repeat(40)}));
});
test('EA-04 keyless authority verifies fixture command invocation and consumes challenge exactly once', t => {
  const f = fixture(t);
  const result = f.consume();
  assert.equal(result.proofType, 'github-artifact-attestation');
  assert.equal(result.verified, true);
  const reopened = new ExecutionChallengeLedger({ authorityDirectory: f.dir });
  assert.throws(() => f.consume({}, reopened), /challenge already consumed/);
});
test('EA-04 keyless authority rejects substituted policy and wrong proof kind', t => {
  const f = fixture(t);
  assert.throws(() => f.consume({ authority: {...f.authority, policy:{...f.policy,signerDigest:'e'.repeat(40)}} }), /differs from issued challenge/);
  assert.throws(() => f.ledger.consume({receipt:{payload:f.payload,signature:'fake'},authority:f.authority,now:f.now+3000}), /authority kind differs/);
});
test('EA-04 keyless authority rejects unpinned executable and changed output', t => {
  const f = fixture(t);
  assert.throws(() => verifyGitHubAttestedExecutionReceipt({...f.args,policy:{...f.policy,ghSha256:'sha256:'+'0'.repeat(64)}}), /untrusted verifier executable/);
  assert.throws(() => verifyGitHubAttestedExecutionReceipt({...f.args,stdout:'forged'}), /output digest mismatch/);
});
test('EA-04 keyless authority fails closed when verifier command exits nonzero', t => {
  const f = fixture(t);
  fs.writeFileSync(f.fake, 'process.exit(1);');
  assert.throws(() => f.consume(), /cryptographic verifier failed/);
});
test('EA-04 keyless authority rejects missing, wrong or unsigned subject metadata', () => {
  const hash = 'a'.repeat(64), digest='sha256:'+hash;
  const v={statement:{predicateType,subject:[{digest:{sha256:hash}}]},signature:{certificate:{}},verifiedTimestamps:[{}]};
  assert.equal(validateGitHubAttestationOutput(JSON.stringify([{verificationResult:v}]),digest),true);
  assert.throws(() => validateGitHubAttestationOutput('[]',digest),/no verified attestation/);
  assert.throws(() => validateGitHubAttestationOutput(JSON.stringify([{verificationResult:{...v,verifiedTimestamps:[]}}]),digest),/trusted timestamp/);
  assert.throws(() => validateGitHubAttestationOutput(JSON.stringify([{verificationResult:v}]),'sha256:'+'b'.repeat(64)),/verified subject/);
});

test('EA-04 authority smoke separates challenge, signer and verifier and pins privileged actions', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/ea04-attestation-smoke.yml', import.meta.url), 'utf8');
  const sign = workflow.slice(workflow.indexOf('  sign-fixture:'), workflow.indexOf('  verify-fixture:'));
  const verify = workflow.slice(workflow.indexOf('  verify-fixture:'));
  assert.match(sign, /needs: issue-fixture/);
  assert.match(sign, /id-token: write/);
  assert.match(sign, /attestations: write/);
  assert.doesNotMatch(sign, /uses: actions\/checkout/);
  assert.match(sign, /uses: actions\/attest@[a-f0-9]{40}/);
  assert.match(verify, /needs: \[issue-fixture, sign-fixture\]/);
  assert.doesNotMatch(verify, /id-token: write|attestations: write/);
  assert.match(verify, /DKF_NATIVE_ATTESTATION_VERIFIED/);
  assert.match(verify, /DKF_SMOKE_REPLAY_REJECTED/);
});
