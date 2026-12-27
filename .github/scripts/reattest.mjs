// Manual, read-only GHCR path. Only the release checksum bundle is signed anew.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { images, validate } from './release-manifest.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const sboms = images.map(image => image + '.cdx.json').sort();
const files = ['manifest.json', ...sboms];
const read = path => readFileSync(path, 'utf8');
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore','pipe','inherit'] }).trim();
const checksums = dir => files.map(file => hash(readFileSync(dir + '/' + file)) + '  ' + file + '\n').join('');

export function refresh(original, sha, evidence, source, scheduled) {
  validate(original, sha);
  assert.deepEqual(Object.keys(original).sort(), ['evidence','images','schema','sha'], 'Require the original build');
  const old = original.evidence.find(e => e.file === 'codeql');
  assert(scheduled.id > old.id, 'Require a newer scheduled run');
  const expected = original.evidence.map(e => e.file === 'codeql' ? { file: 'codeql', ...scheduled } : e);
  assert.deepEqual(evidence, expected, 'Only the reviewed CodeQL replacement is permitted');
  return validate({ ...original, evidence, reattestedFrom: source }, sha);
}

export function reattest(env = process.env, exec = run) {
  const { GITHUB_SHA: sha, GITHUB_REPOSITORY: repo, RUNNER_TEMP: temp } = env;
  assert.equal(repo, 'Hordekiller/Iraniyaragh');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.equal(env.EXPECTED_RELEASE_SHA, sha);
  assert.equal(exec('git','rev-parse','HEAD'), sha);
  assert.match(env.REATTEST, /^[1-9]\d*:[1-9]\d*\/[1-9]\d*:[1-9]\d*$/);
  const [source, scheduled] = env.REATTEST.split('/').map(pair => {
    const [id, attempt] = pair.split(':').map(Number);
    assert(Number.isSafeInteger(id) && Number.isSafeInteger(attempt));
    return { id, attempt };
  });
  const evidence = JSON.parse(env.RELEASE_EVIDENCE);
  const api = path => JSON.parse(exec('gh','api','repos/' + repo + '/actions/' + path));
  const artifactName = 'release-' + sha + '-' + source.attempt;
  const check = () => {
    exec('node','.github/scripts/release-eligibility.mjs');
    const original = api('runs/' + source.id);
    const replacement = api('runs/' + scheduled.id);
    for (const [record, requested] of [[original, source], [replacement, scheduled]]) {
      assert.equal(record.id, requested.id);
      assert.equal(record.run_attempt, requested.attempt);
      assert.equal(record.repository.full_name, repo);
      assert.equal(record.head_repository.full_name, repo);
      assert.equal(record.head_sha, sha);
      assert.equal(record.head_branch, 'main');
      assert.equal(record.status, 'completed');
      assert.equal(record.conclusion, 'success');
    }
    assert.equal(original.path, '.github/workflows/publish-images.yml');
    assert(['workflow_dispatch','workflow_run'].includes(original.event));
    assert.equal(replacement.path, 'dynamic/github-code-scanning/codeql');
    assert.equal(replacement.event, 'dynamic');
    assert.equal(replacement.name, 'Scheduled');
    const list = api('runs/' + source.id + '/artifacts?name=' + artifactName);
    assert.equal(list.total_count, 1);
    assert.equal(list.artifacts.length, 1);
    const [artifact] = list.artifacts;
    assert.equal(artifact.name, artifactName);
    assert.equal(artifact.expired, false);
    assert.equal(artifact.workflow_run.id, source.id);
    assert.equal(artifact.workflow_run.head_sha, sha);
    assert(Number.isSafeInteger(artifact.id) && artifact.id > 0);
    return artifact.id;
  };
  const artifactId = check();
  exec('gh','run','download',String(source.id),'--repo',repo,'--name',artifactName,'--dir','original');
  const cosign = temp + '/cosign';
  const identity = ['--certificate-identity','https://github.com/' + repo + '/.github/workflows/publish-images.yml@refs/heads/main',
    '--certificate-oidc-issuer','https://token.actions.githubusercontent.com','--certificate-github-workflow-sha',sha];
  const verify = dir => exec(cosign,'verify-blob',...identity,'--bundle',dir + '/signature.json',dir + '/SHA256SUMS');
  verify('original');
  const signed = read('original/SHA256SUMS');
  assert.equal(signed, checksums('original'), 'Signed manifest and six original SBOMs required');
  const updated = refresh(JSON.parse(read('original/manifest.json')), sha, evidence,
    { ...source, artifactId, checksumsSha256: hash(signed) }, scheduled);

  const registry = 'ghcr.io/hordekiller/iranyaragh/';
  const checkTags = () => {
    for (const image of images) {
      const name = registry + image;
      const inspect = exec('docker','buildx','imagetools','inspect',name + ':' + sha);
      const digests = [...inspect.matchAll(/^Digest:\s+(sha256:[a-f0-9]{64})[ \t]*$/gm)].map(m => m[1]);
      assert.deepEqual(digests,[updated.images[image]], 'Missing, ambiguous or conflicting SHA tag for ' + image);
    }
  };
  checkTags();
  for (const image of images) {
    exec(cosign,'verify',...identity,registry + image + '@' + updated.images[image]);
  }
  mkdirSync('release');
  for (const file of sboms) copyFileSync('original/' + file,'release/' + file);
  writeFileSync('release/manifest.json', JSON.stringify(updated, null, 2) + '\n');
  writeFileSync('release/SHA256SUMS', checksums('release'));
  assert.equal(check(), artifactId);
  exec(cosign,'sign-blob','--yes','--bundle','release/signature.json','release/SHA256SUMS');
  verify('release');
  checkTags();
  assert.equal(check(), artifactId);
  console.log('Verified original artifact', artifactId, 'and unchanged image set for', sha);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) reattest();
