import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { evaluate, metrics, pageSpeedEvidence, checkDestination } from '../performance/audit.mjs';
import { REQUIRED } from './release-eligibility.mjs';
import { images, validate } from './release-manifest.mjs';

const sha = 'a'.repeat(40);
const manifest = () => ({ sha, schema: 1,
  evidence: Object.keys(REQUIRED).map((file, i) => ({file, id:i+1, attempt:1})),
  images: Object.fromEntries(images.map(name => [name, 'sha256:' + 'a'.repeat(64)])) });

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

test('PageSpeed keeps only numeric measurements and separates origin fallback from page data', () => {
  const url = 'https://iraniyaragh.com/catalog';
  const report = { finalDisplayedUrl: url + '/', categories: {}, audits: {'http-status-code':{score:1}} };
  for (const name of ['performance','accessibility','best-practices','seo'])
    report.categories[name] = { score: 0.86, title: 'untrusted' };
  for (const name of ['largest-contentful-paint','cumulative-layout-shift','total-blocking-time','total-byte-weight'])
    report.audits[name] = { numericValue: 1 };
  checkDestination(report, url);
  for (const target of ['https://iraniyaragh.com/', 'https://example.org/catalog'])
    assert.throws(() => checkDestination(report,target));
  const experience = {metrics:{LARGEST_CONTENTFUL_PAINT_MS:{percentile:2000},
    INTERACTION_TO_NEXT_PAINT:{percentile:'untrusted'}}};
  const data = {lighthouseResult:report, loadingExperience:{...experience,origin_fallback:true},
    originLoadingExperience: experience};
  const result = pageSpeedEvidence(data,url,'mobile');
  assert.equal(result.page,null);
  assert.equal(result.origin.LARGEST_CONTENTFUL_PAINT_MS,2000);
  assert.equal(result.origin.INTERACTION_TO_NEXT_PAINT,null);
  assert.equal(result.scores.accessibility,86);
  assert.doesNotMatch(JSON.stringify(result),/untrusted/);
  report.categories.seo.score = undefined;
  assert.throws(() => pageSpeedEvidence(data,url,'mobile'));
});

test('manifest binds every required workflow to a distinct run and a positive attempt', () => {
  for (const edit of [
    evidence => evidence.pop(),
    evidence => { evidence[0].attempt = 0; },
    evidence => { evidence[1].id = evidence[0].id; },
    evidence => { evidence[0].file = 'unrelated.yml'; },
  ]) {
    const candidate = manifest();
    edit(candidate.evidence);
    assert.throws(() => validate(candidate,sha));
  }
});
