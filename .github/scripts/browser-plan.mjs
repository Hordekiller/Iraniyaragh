import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function inventory(report) {
  assert.deepEqual(report.errors, [], 'Playwright reported errors');
  const tests = new Map();
  function collect(suite) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        const key = spec.id;
        assert(key && !tests.has(key), 'Duplicate or missing Playwright ID ' + key);
        const file = '[' + test.projectName + '] › ' + spec.file;
        assert(!/[\r\n]/.test(file), 'Invalid test list entry');
        tests.set(key, { file, test, title: spec.title });
      }
    }
    for (const nested of suite.suites ?? []) collect(nested);
  }
  collect(report);
  assert(tests.size > 0, 'Empty browser inventory');
  return tests;
}

// A comparison against the current list alone misses tests removed from discovery.
export function checkDiscovery(list, required) {
  const current = inventory(list);
  assert(Object.keys(required).length > 0, 'Empty browser baseline');
  for (const [key,label] of Object.entries(required)) {
    assert(key.startsWith('case/'), 'Invalid Playwright case key');
    const entry = current.get(key.slice(5));
    assert(entry, 'Missing from Playwright discovery: ' + label);
    assert.equal(entry.file + ' › ' + entry.title, label);
  }
}

// Keep serial journeys and file fixtures together. Durations affect placement only.
export function plan(report, durations) {
  const files = new Map();
  for (const {file} of inventory(report).values()) files.set(file, (files.get(file) ?? 0) + 1);
  const groups = [...files].map(([file, count]) => {
    const estimate = file.startsWith('[admin-') || file.startsWith('[api-') ? 30 : 2;
    const seconds = durations[file] ?? estimate * count;
    assert(Number.isFinite(seconds) && seconds > 0);
    return {file,seconds};
  }).sort((a,b) => b.seconds - a.seconds || a.file.localeCompare(b.file, 'en'));
  const shards = Array.from({length:4}, () => ({files:[], seconds:0}));
  for (const {file,seconds} of groups) {
    const selected = shards.reduce((a,b) => a.seconds <= b.seconds ? a : b);
    selected.files.push(file);
    selected.seconds += seconds;
  }
  assert(shards.every(s => s.files.length), 'Empty browser shard');
  return shards;
}

export function verify(list, results, allowedSkips) {
  const expected = inventory(list);
  const actual = inventory(results);
  assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort(), 'Incomplete browser matrix');
  for (const [id,{file,test,title}] of actual) {
    const label = file + ' › ' + title;
    assert.equal(file, expected.get(id).file);
    assert.equal(test.expectedStatus, test.status === 'skipped' ? 'skipped' : 'passed', label);
    if (test.status === 'skipped') {
      assert.equal(allowedSkips[id], label, 'Unreviewed skip: ' + label);
    } else {
      assert.equal(test.status, 'expected', label);
      assert.equal(test.results.length, 1, label);
      assert.equal(test.results[0].status, 'passed', label);
    }
  }
  return actual.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const config = read(new URL('./browser-baseline.json', import.meta.url));
  const list = read('inventory.json');
  if (process.argv[2] === 'snapshot') {
    const labels = [...inventory(list)].map(([id,{file,title}]) => ['case/' + id,file + ' › ' + title]);
    console.log(JSON.stringify(Object.fromEntries(labels.sort(([a],[b]) => a.localeCompare(b,'en'))), null, 2));
    process.exit(0);
  }
  checkDiscovery(list, read(new URL('./browser-required.json', import.meta.url)));
  if (process.argv[2] === 'verify') {
    console.log('Verified browser cases', verify(list,read('results.json'),config.allowedSkips));
  } else {
    const shard = plan(list,config.seconds)[Number(process.argv[2])-1];
    writeFileSync('selection.txt', shard.files.join('\n') + '\n');
    console.log('Planned files', shard.files.length, 'estimated seconds', shard.seconds);
  }
}
