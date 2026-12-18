import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { evaluate, metrics } from '../performance/audit.mjs';
import { images, validate } from './release-manifest.mjs';

const sha = 'a'.repeat(40);
const manifest = () => ({ sha, schema: 1, images: Object.fromEntries(images.map(name => [name, 'sha256:' + 'a'.repeat(64)])) });

test('certification needs the entire registry set and exact commit', () => {
  validate(manifest(), sha);
  for (const image of images) {
    const partial = manifest();
    delete partial.images[image];
    assert.throws(() => validate(partial, sha));
    const floating = manifest();
    floating.images[image] = 'latest';
    assert.throws(() => validate(floating, sha));
  }
  assert.throws(() => validate(manifest(), sha.slice(0, 7)));
  assert.throws(() => validate(manifest(), 'b'.repeat(40)));
  assert.throws(() => validate({...manifest(), images: {...manifest().images, extra: 'test'}}, sha));
});

test('missing measurements, invalid navigation and partial runs never meet a budget', () => {
  for (const report of [{}, {runtimeError:{}}, {audits:{'http-status-code':{score:0}}},
    {audits:{'http-status-code':{score:1}}, categories:{performance:{score:1}}}]) {
    assert.throws(() => metrics(report));
  }
  assert.throws(() => evaluate([], 'desktop'));
  assert.throws(() => evaluate([[95,1000,0,0,100]], 'mobile'));
});

test('median filters one outlier but sustained regressions fail independently', () => {
  const good = [95,1800,0.01,200,900000];
  for (const mode of ['mobile','desktop']) {
    for (const [index, value] of [60,5000,0.15,800,5000000].entries()) {
      const bad = good.with(index,value);
      assert.equal(evaluate([bad,good,good], mode).pass, true);
      assert.equal(evaluate([bad,good,bad], mode).pass, false);
    }
  }
});

test('third-party actions use full commit pins and privileged workflows cannot build a PR', () => {
  for (const file of readdirSync('.github/workflows').filter(f => f.endsWith('.yml'))) {
    const source = readFileSync('.github/workflows/' + file,'utf8');
    for (const [,action] of source.matchAll(/\buses:\s+([^\s]+)/g)) {
      if (!action.startsWith('./')) assert.match(action, /@[a-f0-9]{40}$/, file);
    }
    assert.doesNotMatch(source, /pull_request_target:/);
    if (/packages: write|id-token: write|environment: production/.test(source)) {
      assert.doesNotMatch(source, /pull_request:|actions\/cache@/);
      assert.match(source, /github.ref == 'refs\/heads\/main'/);
    }
  }
});
