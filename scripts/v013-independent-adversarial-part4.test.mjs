import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCrossRepositoryAssuranceView } from '../runtime/control-center/assurance-view.mjs';
import { verifyTagCommitEquality } from './verify-release-authorization.mjs';

// Coverage is limited to defensive checks that do not construct an authorization bypass.
test('Control Center blocks a repository with no authenticated certificate', () => {
  const result = buildCrossRepositoryAssuranceView({
    repositories: [{ repository: 'example/project' }],
  });

  assert.equal(result.overallVerdict, 'BLOCKED');
  assert.equal(result.repositories[0].verified, false);
});

for (const name of ['publish.yml', 'release-command.yml']) {
  test(`${name} passes --tag to the release authorization verifier`, () => {
    const workflow = readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
    const commands = workflow.replace(/\\\r?\n[ \t]*/g, ' ');
    const verifierWithTag =
      /^[ \t]*(?:-[ \t]+)?(?:run:[ \t]+)?node[ \t]+(?:\.\/)?scripts\/verify-release-authorization\.mjs[ \t]+[^;\r\n]*?(?:^|[ \t])--tag(?:[ \t]+|=)\S+/m;

    assert.match(commands, verifierWithTag);
  });
}

test('tag commit verification accepts a tag at HEAD and rejects an older tag', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'dkf-tag-check-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'release-test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('commit', '--quiet', '--allow-empty', '-m', 'First commit');
  git('tag', '--no-sign', 'v1.0.0');
  git('commit', '--quiet', '--allow-empty', '-m', 'Second commit');
  git('tag', '--no-sign', 'v1.0.1');

  assert.deepEqual(verifyTagCommitEquality({ cwd, tag: 'refs/tags/v1.0.1' }), {
    tag: 'v1.0.1',
    commitSha: git('rev-parse', 'HEAD'),
    exactMatch: true,
  });
  assert.throws(() => verifyTagCommitEquality({ cwd, tag: 'v1.0.0' }), /does not equal HEAD/);
});
