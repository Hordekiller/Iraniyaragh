import test from 'node:test';
import assert from 'node:assert/strict';
import { validateScan } from './workflow-security.mjs';

function report() {
  return ['metrics', 'publish-images'].map((name) => ({
    ident: 'dangerous-triggers',
    ignored: false,
    determinations: { severity: 'High' },
    locations: [
      {
        symbolic: {
          key: { Local: { verbatim_path: '.github/workflows/' + name + '.yml' } },
          route: { route: [{ Key: 'on' }, { Key: 'workflow_run' }] },
        },
      },
    ],
  }));
}

test('only the exact two reviewed event consumers can pass the trigger audit', () => {
  validateScan(14, report());
  assert.throws(() => validateScan(14, report(), () => 'changed'));
  for (const mutate of [
    (list) => list.pop(),
    (list) => list.push(list[0]),
    (list) => {
      list[0].ident = 'template-injection';
    },
    (list) => {
      list[1].ignored = true;
    },
    (list) => {
      list[1].locations[0].symbolic.route.route[1].Key = 'pull_request_target';
    },
    (list) => {
      list[0].locations[0].symbolic.key.Local.verbatim_path = '.github/workflows/ci.yml';
    },
  ]) {
    const list = report();
    mutate(list);
    assert.throws(() => validateScan(14, list));
  }
  for (const code of [0, 1, null, 13]) assert.throws(() => validateScan(code, report()));
});
