import {
  verifyEvidenceCertificate,
  verifyAuthenticatedEvidenceCertificate,
} from '../orchestration/evidence-certificate.mjs';

export function buildCrossRepositoryAssuranceView({ repositories = [], trustPolicy = null } = {}) {
  if (!Array.isArray(repositories)) {
    throw new Error('repositories must be an array');
  }

  const entries = [];
  let totalBlockers = 0;
  let authorizedCount = 0;

  for (const repo of repositories) {
    const repoId = typeof repo?.repository === 'string' ? repo.repository : 'unknown';
    const blockers = [];
    let verified = false;
    let verdict = 'BLOCKED';
    let certificateSha256 = null;

    if (!repo?.signedCertificate) {
      blockers.push({ code: 'MISSING_AUTHENTICATED_EVIDENCE_CERTIFICATE', repository: repoId });
    } else {
      try {
        if (!(trustPolicy?.authorities instanceof Map)) {
          throw new Error('Missing independently pinned trust policy');
        }
        const activeCert = repo.signedCertificate.certificate;
        // Resolve trusted authority exclusively from independently pinned
        // trustPolicy — never fall back to caller/attacker-supplied repo.authority.
        const resolvedAuthority = trustPolicy.authorities.get(repo.signedCertificate.authorityId) ?? null;
        const auth = verifyAuthenticatedEvidenceCertificate({
          signedCertificate: repo.signedCertificate,
          authority: resolvedAuthority,
          expectedCommitSha: repo.expectedCommitSha ?? null,
          expectedTreeSha: repo.expectedTreeSha ?? null,
        });
        const res = { valid: auth.authenticated, certificateSha256: auth.certificateSha256 };
        verified = res.valid;
        certificateSha256 = res.certificateSha256;
        if (activeCert.repository !== repoId) {
          blockers.push({ code: 'CERTIFICATE_REPOSITORY_MISMATCH', repository: repoId, certificateRepository: activeCert.repository });
        }
        for (const b of activeCert.blockers ?? []) {
          blockers.push({ ...b, repository: repoId });
        }
        if (activeCert.acceptanceState !== 'ACCEPTED') {
          blockers.push({ code: 'ACCEPTANCE_NOT_ACCEPTED', repository: repoId });
        }
        if (!activeCert.ciPassed) {
          blockers.push({ code: 'ORDERED_CI_NOT_PASSED', repository: repoId });
        }
        if (activeCert.releaseVerdict !== 'AUTHORIZED' && blockers.length === 0) {
          blockers.push({ code: 'RELEASE_GATE_NOT_AUTHORIZED', repository: repoId });
        }
        verdict = blockers.length === 0 && activeCert.releaseVerdict === 'AUTHORIZED'
          ? 'AUTHORIZED'
          : 'BLOCKED';
      } catch (err) {
        blockers.push({ code: 'INVALID_EVIDENCE_CERTIFICATE', repository: repoId, reason: err.message });
      }
    }

    totalBlockers += blockers.length;
    if (verdict === 'AUTHORIZED') authorizedCount += 1;

    entries.push(Object.freeze({
      repository: repoId,
      verified,
      verdict,
      certificateSha256,
      blockerCount: blockers.length,
      blockers: Object.freeze(blockers),
    }));
  }

  return Object.freeze({
    schemaVersion: '1.0.0',
    totalRepositories: entries.length,
    authorizedRepositories: authorizedCount,
    blockedRepositories: entries.length - authorizedCount,
    totalBlockers,
    overallVerdict: entries.length > 0 && authorizedCount === entries.length ? 'AUTHORIZED' : 'BLOCKED',
    repositories: Object.freeze(entries),
  });
}
