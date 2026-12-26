import assert from 'node:assert/strict';
import test from 'node:test';
import { readCoverage, changedLines, assess, readShippingRehearsalCoverage, shippingRehearsalReports } from './changed-coverage.mjs';

const file = 'apps/api/src/modules/auth/example.ts';
const record = (data) => 'TN:\nSF:src/modules/auth/example.ts\n' + data + '\nend_of_record\n';

test('a line exercised by either suite counts once, regardless of suite order', () => {
  const data = readCoverage(record('DA:1,0\nDA:2,2'));
  readCoverage(record('DA:1,4\nDA:2,0\nDA:3,0'), data);
  assert.deepEqual(
    [...data.values()][0],
    new Map([
      [1, true],
      [2, true],
      [3, false],
    ]),
  );
  for (const invalid of ['', record('DA:1,-1'), record('DA:1,3').replace('end_of_record', ''), 'DA:1,4']) {
    assert.throws(() => readCoverage(invalid));
  }
});

test('diff ignores deleted lines, reports only changed executable lines, and enforces stricter critical modules', () => {
  const lines = changedLines('@@ -1 +1,0 @@\n@@ -7,2 +6 @@ function\n@@ -9,0 +13,5 @@');
  assert.deepEqual([...lines], [6, 13, 14, 15, 16, 17]);
  const hits = new Map([
    [2, true],
    [6, true],
    [13, true],
    [14, false],
    [15, true],
    [16, true],
  ]);
  assert.deepEqual(assess(file, '', lines, hits), {
    covered: 4,
    total: 5,
    taken: 0,
    branches: 0,
    minimum: 90,
    pass: false,
  });
  assert.equal(assess('apps/web/src/a.ts', '', lines, hits).pass, true);
  hits.set(13, false);
  assert.equal(assess('apps/web/src/a.ts', '', lines, hits).pass, false);
});

test('unloaded modules with runtime code fail even if every other module passed', () => {
  const lines = new Set([1]);
  assert.equal(assess(file, 'export type Id = string', lines), null);
  assert.throws(() => assess(file, 'export const price = 1', lines), /Missing executable/);
  assert.throws(
    () => assess('apps/admin/src/Page.tsx', 'export const Page = () => <main/>', lines),
    /Missing executable/,
  );
});

test('JSX branches without a separate statement still block when a path is untested', () => {
  const branches = new Map();
  const data = readCoverage(
    record('DA:1,2\nBRDA:2,0,0,2\nBRDA:2,0,1,-20\nBRDA:4,1,0,-'),
    new Map(),
    branches,
  );
  const evaluate = () => assess(file, '', new Set([2]), [...data.values()][0], [...branches.values()][0]);
  assert.equal(evaluate().total, 0);
  assert.equal(evaluate().pass, false);
  readCoverage(record('DA:1,1\nBRDA:2,0,0,-\nBRDA:2,0,1,1'), data, branches);
  assert.equal(evaluate().taken, 2);
  assert.equal(evaluate().pass, true);
  assert.throws(() => readCoverage(record('DA:1,1\nBRDA:2,0,1,invalid')));
});

test('requires every committed probe and credits measured execution without reducing minima', () => {
  const paths = [];
  const hits = readCoverage(record('DA:1,0\nBRDA:1,0,0,0'));
  const branches = new Map();
  readShippingRehearsalCoverage('fixture/', hits, branches, path => {
    paths.push(path);
    return record('DA:1,2\nBRDA:1,0,0,1\nBRDA:1,0,1,0');
  });
  assert.deepEqual(paths, shippingRehearsalReports.map(name => 'fixture/rehearsal/' + name + '/lcov.info'));
  const result = assess(file, '', new Set([1]), [...hits.values()][0], [...branches.values()][0]);
  assert.equal(result.covered, 1);
  assert.equal(result.taken, 1);
  assert.equal(result.minimum, 90);
  assert.equal(result.pass, false);
  assert.throws(() => readShippingRehearsalCoverage('fixture/', new Map(), new Map(), () => record('DA:1,0')), /no measured execution/);
  assert.throws(() => readShippingRehearsalCoverage('fixture/', new Map(), new Map(), path => {
    if (path.includes('dynamic-consumption')) throw Error('missing report');
    return record('DA:1,1');
  }), /missing report/);
});
