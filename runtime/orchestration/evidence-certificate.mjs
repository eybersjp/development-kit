import { createHash, createPublicKey, sign, verify } from 'node:crypto';

export class EvidenceCertificateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EvidenceCertificateError';
  }
}

const GIT_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function stableSort(value) {
  if (Array.isArray(value)) return value.map(stableSort);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((k) => [k, stableSort(value[k])]));
}

function digestCertificateBody(body) {
  return 'sha256:' + createHash('sha256')
    .update('DKF-EVIDENCE-CERTIFICATE-v1\n' + JSON.stringify(stableSort(body)))
    .digest('hex');
}

export function digestReleaseEvidence({ ownerApproval = null, stagingSmoke = null, productionConfig = null, rollbackPlan = null } = {}) {
  return 'sha256:' + createHash('sha256')
    .update('DKF-RELEASE-EVIDENCE-v1\n' + JSON.stringify(stableSort({
      ownerApproval,
      stagingSmoke,
      productionConfig,
      rollbackPlan,
    })))
    .digest('hex');
}

export function digestCiMatrixInput(ciMatrixInput) {
  return 'sha256:' + createHash('sha256')
    .update('DKF-CI-MATRIX-INPUT-v1\n' + JSON.stringify(stableSort(ciMatrixInput ?? null)))
    .digest('hex');
}

export function createEvidenceCertificate({
  repository,
  commitSha,
  treeSha,
  contractId,
  runId,
  acceptanceState,
  ciMatrix = null,
  ciMatrixInput = null,
  releaseGate = null,
  receipts = [],
  releaseEvidence = null,
} = {}) {
  if (!REPO_RE.test(repository ?? '')) throw new EvidenceCertificateError('Valid repository is required');
  if (!GIT_SHA.test(commitSha ?? '') || !GIT_SHA.test(treeSha ?? '')) {
    throw new EvidenceCertificateError('Valid commitSha and treeSha are required');
  }
  if (typeof contractId !== 'string' || !contractId.trim() || typeof runId !== 'string' || !runId.trim()) {
    throw new EvidenceCertificateError('contractId and runId are required');
  }
  if (!['ACCEPTED', 'PENDING', 'BLOCKED'].includes(acceptanceState)) {
    throw new EvidenceCertificateError('Valid acceptanceState is required');
  }

  const normalizedReceipts = [...receipts]
    .map((r) => ({
      authorityId: r.authorityId,
      executionId: r.executionId,
      criterionId: r.criterionId,
      receiptSha256: r.receiptSha256,
    }))
    .sort((a, b) => {
      const ka = `${a.criterionId}\0${a.authorityId}\0${a.executionId}\0${a.receiptSha256}`;
      const kb = `${b.criterionId}\0${b.authorityId}\0${b.executionId}\0${b.receiptSha256}`;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });

  const body = {
    schemaVersion: '1.0.0',
    repository,
    commitSha,
    treeSha,
    contractId: contractId.trim(),
    runId: runId.trim(),
    acceptanceState,
    ciPassed: ciMatrix?.passed === true,
    releaseVerdict: releaseGate?.verdict ?? 'BLOCKED',
    receipts: normalizedReceipts,
    blockers: [
      ...(ciMatrix?.blockers ?? []),
      ...(releaseGate?.blockers ?? []),
    ],
    ...(releaseEvidence
      ? { releaseEvidenceSha256: digestReleaseEvidence(releaseEvidence) }
      : releaseGate?.releaseEvidenceSha256
        ? { releaseEvidenceSha256: releaseGate.releaseEvidenceSha256 }
        : {}),
    ...(ciMatrixInput
      ? { ciMatrixInputSha256: digestCiMatrixInput(ciMatrixInput) }
      : {}),
  };

  return Object.freeze({
    ...body,
    certificateSha256: digestCertificateBody(body),
  });
}

export function verifyEvidenceCertificate(certificate, { expectedCommitSha = null, expectedTreeSha = null } = {}) {
  if (!certificate || typeof certificate !== 'object') throw new EvidenceCertificateError('Certificate object is required');
  const { certificateSha256, ...body } = certificate;
  const computed = digestCertificateBody(body);
  if (certificateSha256 !== computed) {
    throw new EvidenceCertificateError('Evidence certificate digest mismatch (tampered or corrupted)');
  }
  if (expectedCommitSha && certificate.commitSha !== expectedCommitSha) {
    throw new EvidenceCertificateError('Evidence certificate commitSha mismatch');
  }
  if (expectedTreeSha && certificate.treeSha !== expectedTreeSha) {
    throw new EvidenceCertificateError('Evidence certificate treeSha mismatch');
  }
  return Object.freeze({ valid: true, certificateSha256: computed });
}

function certificateSigningBytes(certificate) {
  verifyEvidenceCertificate(certificate);
  return Buffer.from('DKF-EVIDENCE-CERTIFICATE-SIG-v1\n' + JSON.stringify(stableSort(certificate)), 'utf8');
}

export function signEvidenceCertificate({ certificate, privateKey, authorityId } = {}) {
  if (typeof authorityId !== 'string' || !authorityId.trim()) {
    throw new EvidenceCertificateError('authorityId is required to sign evidence certificate');
  }
  const bytes = certificateSigningBytes(certificate);
  const signature = sign(null, bytes, privateKey).toString('base64');
  return Object.freeze({
    schemaVersion: '1.0.0',
    authorityId: authorityId.trim(),
    certificate,
    signature,
  });
}

export function verifyAuthenticatedEvidenceCertificate({
  signedCertificate,
  authority,
  expectedCommitSha = null,
  expectedTreeSha = null,
} = {}) {
  if (!signedCertificate || typeof signedCertificate !== 'object' || !signedCertificate.certificate || typeof signedCertificate.signature !== 'string') {
    throw new EvidenceCertificateError('Signed evidence certificate is required');
  }
  if (!authority || typeof authority.id !== 'string' || !authority.publicKey) {
    throw new EvidenceCertificateError('Trusted authority with Ed25519 publicKey is required');
  }
  if (signedCertificate.authorityId !== authority.id) {
    throw new EvidenceCertificateError('Certificate authorityId does not match trusted authority');
  }
  const digestResult = verifyEvidenceCertificate(signedCertificate.certificate, { expectedCommitSha, expectedTreeSha });
  let key;
  try { key = createPublicKey(authority.publicKey); } catch { throw new EvidenceCertificateError('Invalid authority publicKey'); }
  if (key.asymmetricKeyType !== 'ed25519') throw new EvidenceCertificateError('Authority publicKey must be Ed25519');
  const sig = Buffer.from(signedCertificate.signature, 'base64');
  if (sig.length !== 64 || !verify(null, certificateSigningBytes(signedCertificate.certificate), key, sig)) {
    throw new EvidenceCertificateError('Evidence certificate cryptographic signature verification failed');
  }
  return Object.freeze({
    authenticated: true,
    authorityId: authority.id,
    certificateSha256: digestResult.certificateSha256,
  });
}

export function renderEvidenceCertificateMarkdown(certificate) {
  verifyEvidenceCertificate(certificate);
  const lines = [
    '# DKF Engineering Assurance Evidence Certificate',
    '',
    `- **Repository:** \`${certificate.repository}\``,
    `- **Commit SHA:** \`${certificate.commitSha}\``,
    `- **Tree SHA:** \`${certificate.treeSha}\``,
    `- **Contract / Run:** \`${certificate.contractId}\` / \`${certificate.runId}\``,
    `- **Acceptance State:** \`${certificate.acceptanceState}\``,
    `- **Ordered CI Passed:** \`${certificate.ciPassed}\``,
    `- **Release Gate Verdict:** \`${certificate.releaseVerdict}\``,
    `- **Certificate Digest:** \`${certificate.certificateSha256}\``,
    '',
    '## Authenticated Execution Receipts',
  ];
  if (certificate.receipts.length === 0) {
    lines.push('- None');
  } else {
    for (const r of certificate.receipts) {
      lines.push(`- \`${r.criterionId}\` | authority=\`${r.authorityId}\` | exec=\`${r.executionId}\` | digest=\`${r.receiptSha256}\``);
    }
  }
  lines.push('', '## Blockers');
  if (certificate.blockers.length === 0) {
    lines.push('- None');
  } else {
    for (const b of certificate.blockers) {
      lines.push(`- \`${b.code}\``);
    }
  }
  return lines.join('\n') + '\n';
}
