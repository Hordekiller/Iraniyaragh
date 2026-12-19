import { REQUIRED } from './release-eligibility.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const images = ['admin','api','api-migrate','pdf-render-worker','storefront','web'];
export function validate(manifest, sha) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.sha, sha);
  assert.deepEqual(Object.keys(manifest.images).sort(), images);
  for (const image of images) assert.match(manifest.images[image], /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(manifest.evidence.map(item => item.file), Object.keys(REQUIRED));
  const runs = new Set();
  for (const {id, attempt} of manifest.evidence) {
    assert(Number.isSafeInteger(id) && id > 0 && !runs.has(id), 'Invalid workflow run ID');
    assert(Number.isSafeInteger(attempt) && attempt > 0, 'Invalid workflow attempt');
    runs.add(id);
  }
  return manifest;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sha = process.env.GITHUB_SHA;
  const entries = readFileSync('digests', 'utf8').trim().split('\n').map(line => line.split(' '));
  assert.equal(entries.length, images.length);
  const manifest = validate({schema: 1, sha, images: Object.fromEntries(entries),
    evidence: JSON.parse(process.env.RELEASE_EVIDENCE)}, sha);
  writeFileSync('release/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
}
