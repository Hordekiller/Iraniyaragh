import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkScanner } from './clamav-probe.mjs';

test('checks distinct in-memory controls through the fixed internal endpoint', async () => {
  const sent = [];
  await checkScanner(async (bytes, target) => {
    assert.deepEqual(target, { host: 'malware-scanner', port: 3310, timeoutMs: 15000 });
    sent.push(bytes);
    return bytes.length === 68 ? 'INFECTED' : 'CLEAN';
  });
  assert.deepEqual(sent.map(bytes => bytes.length === 68), [false, true, false]);
  assert.deepEqual(sent[0], sent[2]);
});

for (const [scenario, replies] of [
  ['false positive', ['INFECTED']],
  ['missed detection', ['CLEAN', 'CLEAN']],
  ['scanner unavailable', ['CLEAN', 'UNAVAILABLE']],
  ['failed recovery', ['CLEAN', 'INFECTED', 'UNAVAILABLE']],
]) {
  test('rejects ' + scenario + ' immediately', async () => {
    let count = 0;
    await assert.rejects(checkScanner(async () => replies[count++]), /control failed/);
    assert.equal(count, replies.length);
  });
}
