import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const api = spawn(process.execPath, ['dist/src/main.js'], { stdio: 'inherit' });
const origin = 'http://127.0.0.1:4000/api/v1';
try {
  let ready;
  for (let attempt = 0; attempt < 30; attempt++) {
    if (api.exitCode !== null || api.signalCode !== null) throw new Error('API exited before readiness.');
    const response = await fetch(origin + '/health/ready', { signal: AbortSignal.timeout(2000) }).catch(() => null);
    if (response?.ok) {
      ready = await response.json();
      break;
    }
    await response?.body?.cancel();
    await delay(1000);
  }
  assert.equal(ready?.status, 'ready');
  assert.equal(ready?.checks?.database?.status, 'up');

  const live = await fetch(origin + '/health/live', { signal: AbortSignal.timeout(2000) });
  assert.equal(live.status, 200);
  assert.equal((await live.json()).status, 'ok');

  const protectedRoute = await fetch(origin + '/orders/admin/six-feature-order/shipment/tracking', {
    method: 'POST',
    signal: AbortSignal.timeout(2000),
  });
  assert.equal(protectedRoute.status, 401);
  await protectedRoute.body?.cancel();
  console.log('API liveness, restored database readiness and shipment route authentication verified.');
} finally {
  api.kill();
}
