import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('./newsletter-secret-guard.sh', import.meta.url));
const placeholder = 'fixture-private-only';
test('newsletter preflight permits absent secret, rejects shared leak and malformed or broad private file without printing value', () => {
  const root = mkdtempSync(join(tmpdir(), 'iyr-newsletter-guard-'));
  const shared = join(root, 'shared'), privateEnv = join(root, 'private');
  const check = (expected, version = '2.30.0') => {
    const result = spawnSync('bash', [script, shared, privateEnv, version], { encoding: 'utf8' });
    assert.equal(result.status, expected);
    assert.ok(!result.stdout.includes(placeholder) && !result.stderr.includes(placeholder), 'fixture value must not appear in output');
  };
  try {
    writeFileSync(shared, 'NEWSLETTER_SMS_API_KEY=\n'); check(0);
    for (const old of ['2.29.9','1.29.2','unknown','']) check(1,old);
    for (const supported of ['v2.30.0','2.31.1','5.5.1']) check(0,supported);
    writeFileSync(shared, 'NEWSLETTER_SMS_API_KEY=""\n'); check(0);
    writeFileSync(shared, 'NEWSLETTER_SMS_API_KEY='+placeholder+'\n'); check(1);
    writeFileSync(shared, 'export NEWSLETTER_SMS_API_KEY = '+placeholder+'\n'); check(1);
    writeFileSync(shared, 'NEWSLETTER_SMS_ENABLED=false\n'); check(0);
    writeFileSync(privateEnv, 'NEWSLETTER_SMS_API_KEY='+placeholder+'\n', { mode: 0o600 }); check(0);
    chmodSync(privateEnv, 0o644); check(1);
    chmodSync(privateEnv, 0o400); check(0);
    chmodSync(privateEnv, 0o600);
    writeFileSync(privateEnv, 'NEWSLETTER_SMS_API_KEY='+placeholder+'\nSMS_PROVIDER_MODE=live\n'); check(1);
    writeFileSync(privateEnv, 'NEWSLETTER_SMS_API_KEY=\n'); check(1);
    rmSync(privateEnv); symlinkSync(shared, privateEnv); check(1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
