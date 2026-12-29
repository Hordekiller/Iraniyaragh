import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = new URL('../../scripts/deploy/release-storage-preview.sh', import.meta.url).pathname;
const current = 'a'.repeat(40);
const rollback = 'b'.repeat(40);
const history = 'c'.repeat(40);
const registry = 'ghcr.io/hordekiller/iranyaragh/';
const roles = {
  api: 'api', 'media-worker': 'api', 'media-bucket': 'api', migrate: 'api-migrate',
  'pdf-render-worker': 'pdf-render-worker', admin: 'admin', storefront: 'storefront', web: 'web',
};
const imageNames = [...new Set(Object.values(roles))];
const hex = (n) => n.toString(16).padStart(64, '0');
const refs = (offset) => Object.fromEntries(imageNames.map((name, i) =>
  [name, registry + name + '@sha256:' + hex(offset + i)]));
const currentRefs = refs(10);
const rollbackRefs = refs(20);
const historyRefs = refs(30);

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'release-preview-'));
  t.after(() => rmSync(root, { recursive: true }));
  const dir = join(root, 'infrastructure/docker');
  const bin = join(root, 'bin');
  mkdirSync(join(dir, 'releases'), { recursive: true });
  mkdirSync(join(dir, 'backups'));
  mkdirSync(bin);
  writeFileSync(join(dir, '.operation.lock'), '');
  writeFileSync(join(dir, '.env.staging'),
    'COMPOSE_PROJECT_NAME=iranyaragh\nIMAGE_TAG=' + current + '\nPOSTGRES_PASSWORD=do-not-print-synthetic-secret\n');
  for (const [sha, images] of [[current, currentRefs], [rollback, rollbackRefs], [history, historyRefs]]) {
    const file = join(dir, 'releases', sha + '.yml');
    writeFileSync(file, JSON.stringify({ services: Object.fromEntries(
      Object.entries(roles).map(([role, name]) => [role, { image: images[name] }]),
    ) }));
    writeFileSync(file + '.deployed', '');
  }
  const images = [currentRefs, rollbackRefs, historyRefs].flatMap(Object.values).map((ref, i) =>
    ({ id: 'sha256:' + hex(100 + i), refs: [ref], tags: [], logicalBytes: 1750 }));
  const imageByRef = (ref) => images.find((image) => image.refs.includes(ref));
  const containers = Object.keys(roles).filter((role) => !['media-bucket', 'migrate'].includes(role)).map((role) =>
    ({ image: imageByRef(currentRefs[roles[role]]).id, project: 'iranyaragh', role, state: 'running', health: 'healthy' }));
  for (const role of ['postgres', 'redis', 'object-store', 'malware-scanner', 'bale-support-worker']) {
    const id = 'sha256:' + hex(200 + containers.length);
    images.push({ id, refs: [], tags: [], logicalBytes: 4050 });
    containers.push({ image: id, project: 'iranyaragh', role, state: 'running', health: 'healthy' });
  }
  const fixture = join(root, 'fixture.json');
  writeFileSync(join(bin, 'docker'), `#!/usr/bin/env node
const {readFileSync}=require('node:fs');
const f=JSON.parse(readFileSync(process.env.FIXTURE,'utf8'));
const args=process.argv.slice(4);
const [command, action]=args;
const print=rows=>rows.forEach(r=>console.log(JSON.stringify(r)));
if(command==='ps' && action==='--all') {
  if (!args.includes('--no-trunc')) process.exit(2);
  f.containers.forEach((r,i)=>console.log((i+100).toString(16).padStart(64,'0')));
} else if(command==='image' && action==='ls') f.images.forEach(r=>console.log(r.id));
else if(command==='container' && action==='inspect') print(f.containers);
else if(command==='image' && action==='inspect') print(f.images);
else if(command==='info' && action==='--format') console.log(f.root);
else process.exit(9);
`, { mode: 0o700 });
  writeFileSync(join(bin, 'df'), `#!/usr/bin/env node
const fs = require('node:fs');
const path = process.env.FIXTURE;
const f = JSON.parse(fs.readFileSync(path, 'utf8'));
if (f.changed === 'tags') {
  const row = f.images.find(row => row.refs.includes(${JSON.stringify(historyRefs.web)}));
  if (!row.tags.includes('local/recovery:manual')) row.tags.push('local/recovery:manual');
} else if (f.changed === 'health') {
  f.containers.find(row => row.role === 'redis').health = 'unhealthy';
}
if (f.changed) fs.writeFileSync(path, JSON.stringify(f));
console.log('Filesystem 1024-blocks Used Available Capacity Mounted on');
console.log('/dev/test 10000000 7790000 2210000 77% /');
`, { mode: 0o700 });
  const env = { PATH: bin + ':' + process.env.PATH, FIXTURE: fixture };
  function run({ locked = false, changed } = {}) {
    writeFileSync(fixture, JSON.stringify({ containers, images, root, changed }));
    const args = [script, root, rollback, history];
    return locked
      ? spawnSync('flock', [join(dir, '.operation.lock'), ...args], { env, encoding: 'utf8' })
      : spawnSync(script, args.slice(1), { env, encoding: 'utf8' });
  }
  return { run, dir, containers, images, imageByRef };
}

test('reports only bounded inventory and identifies used, shared and unrelated references', (t) => {
  const { run, imageByRef, containers } = setup(t);
  const stopped = imageByRef(historyRefs.admin);
  containers.push({ image: stopped.id, project: 'another-project', role: 'sample', state: 'exited', health: null });
  imageByRef(historyRefs.api).refs = [];
  imageByRef(currentRefs.api).refs.push(historyRefs.api);
  imageByRef(historyRefs['pdf-render-worker']).refs = [];
  imageByRef(currentRefs['api-migrate']).refs.push(historyRefs['pdf-render-worker']);
  imageByRef(historyRefs.storefront).tags.push('local/recovery:manual');
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /do-not-print-synthetic-secret|another-project|local\/recovery/);
  const report = JSON.parse(result.stdout);
  assert.equal(report.mode, 'report-only');
  assert.deepEqual(report.blockers, []);
  assert.deepEqual(report.storage, { dockerFreeKiB: 2210000, backupFreeKiB: 2210000, deployFloorKiB: 10485760 });
  assert.equal(report.protected.baleWorkerImages.length, 1);
  const byRef = Object.fromEntries(report.historicalImages.map((item) => [item.ref, item]));
  assert.equal(byRef[historyRefs.admin].status, 'in-use');
  assert.equal(byRef[historyRefs.api].status, 'in-use');
  assert.equal(byRef[historyRefs['pdf-render-worker']].status, 'retained-release');
  assert.equal(byRef[historyRefs.storefront].status, 'other-tag-reference');
  assert.equal(byRef[historyRefs.web].status, 'requires-off-host-proof-and-fresh-host-checks');
  assert.equal(byRef[historyRefs.web].reclaimableBytes, null);
});

test('shows missing rollback image, current digest mismatch and health blockers', (t) => {
  const { run, imageByRef, containers } = setup(t);
  imageByRef(rollbackRefs['api-migrate']).refs = [];
  containers.find((row) => row.role === 'redis').health = 'unhealthy';
  containers.find((row) => row.role === 'api').image = imageByRef(historyRefs.api).id;
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.protected.rollbackMissing, [rollbackRefs['api-migrate']]);
  assert.deepEqual(report.blockers, [
    { reason: 'missing-or-unhealthy-services', roles: ['redis'] },
    { reason: 'current-release-unproven', roles: ['api'] },
    { reason: 'rollback-images-incomplete' },
  ]);
  assert.equal(report.historicalImages.find((item) => item.ref === historyRefs.web).status,
    'blocked-by-incomplete-inventory');
});

test('refuses concurrent releases, invalid pins and missing locks without writing them', (t) => {
  const { run, dir } = setup(t);
  const locked = run({ locked: true });
  assert.notEqual(locked.status, 0);
  assert.match(locked.stderr, /another release operation/);
  writeFileSync(join(dir, 'releases', history + '.yml'), '{"services":{"api":{"image":"foreign"}}}');
  const invalid = run();
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /invalid pins/);
  rmSync(join(dir, '.operation.lock'));
  const absent = run();
  assert.notEqual(absent.status, 0);
  assert.match(absent.stderr, /existing release lock/);
});


for (const changed of ['tags', 'health']) {
  test('rejects a concurrent ' + changed + ' change with unchanged Docker IDs', (t) => {
    const { run } = setup(t);
    const result = run({ changed });
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Docker .*metadata changed during capture/);
  });
}
