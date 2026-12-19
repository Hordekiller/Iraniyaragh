import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDiscovery, plan, verify } from './browser-plan.mjs';

function fixture() {
  const specs = Array.from({length:8}, (_, i) => ({
    title:'case ' + i, id:String(i), file:Math.floor(i/2) + '.spec.ts',
    tests:[{projectName:'admin-mobile',expectedStatus:'passed',status:'expected',results:[{status:'passed'}]}],
  }));
  return {errors:[],suites:[{suites:[{specs}]}]};
}

test('new files automatically join the plan and serial files stay on one runner', () => {
  const shards = plan(fixture(), {'[admin-mobile] › 1.spec.ts':200});
  assert.deepEqual(shards.map(s => s.seconds), [200,60,60,60]);
  assert.equal(new Set(shards.flatMap(s=>s.files)).size,4);
});

test('discovery loss blocks CI even if the remaining tests all passed and counts stayed equal', () => {
  const required = { 'case/0': '[admin-mobile] › 0.spec.ts › case 0' };
  checkDiscovery(fixture(),required);
  const changed = fixture();
  changed.suites[0].suites[0].specs[0].id = 'replacement';
  assert.equal(verify(changed,changed,{}),8);
  assert.throws(() => checkDiscovery(changed,required), /Missing from Playwright/);
  assert.throws(() => checkDiscovery(changed,{}), /Empty browser baseline/);
});

test('missing, duplicate, skipped, flaky, failed, expected-failure and unexecuted tests block the matrix', () => {
  const list = fixture();
  assert.equal(verify(list,fixture(),{}),8);
  for (const mutate of [
    cases => cases.pop(), cases => cases.push(cases[0]),
    cases => { cases[0].tests[0].status = 'unexpected'; },
    cases => { cases[0].tests[0].status = 'flaky'; },
    cases => { cases[0].tests[0].results.unshift({status:'failed'}); },
    cases => { cases[0].tests[0].expectedStatus = 'failed'; },
    cases => { cases[0].tests[0].results = []; },
    cases => { Object.assign(cases[0].tests[0],{status:'skipped',expectedStatus:'skipped'}); },
  ]) {
    const report = fixture();
    mutate(report.suites[0].suites[0].specs);
    assert.throws(() => verify(list,report,{}));
  }
});
