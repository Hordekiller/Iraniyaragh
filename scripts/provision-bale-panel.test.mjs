import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, mkdtemp, open, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('provisions an API-only secret offline with owner-only permissions and no overwrite', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'iy-panel-provision-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const src = join(dir, 'source.json');
  const target = join(dir, 'panel.json');
  const token = randomBytes(32).toString('hex');
  const operators = [{ senderId: '101', chatId: '102' }, { senderId: '201', chatId: '202' }];
  const source = { botUsername: 'Iraniyaragh_bot', botId: '901', operators, token };
  const script = fileURLToPath(new URL('./provision-bale-panel.mjs', import.meta.url));
  const run = (input, status) => {
    const result = spawnSync(process.execPath, [script, input, dir], { encoding: 'utf8', env: {} });
    assert.equal(result.status, status);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.includes(token), false);
    assert.equal(result.stderr.includes('101'), false);
  };
  await writeFile(src, JSON.stringify(source), { mode: 0o644 });
  run(src, 1);
  await chmod(src, 0o600);
  await symlink(src, join(dir, 'alias'));
  run(join(dir, 'alias'), 1);
  await writeFile(src, JSON.stringify({ ...source, operators: [operators[0], operators[0]] }));
  run(src, 1);
  await writeFile(src, JSON.stringify(source));
  run(src, 0);
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    assert.equal((await handle.stat()).mode & 0o777, 0o600);
    const content = await handle.readFile('utf8');
    assert.equal(content.includes(token), false);
    assert.deepEqual(JSON.parse(content), { botUsername: source.botUsername, operators,
      verificationKeyHex: createHmac('sha256', 'WebAppData').update(token).digest('hex') });
  } finally {
    await handle.close();
  }
  run(src, 1);
  assert.deepEqual((await readdir(dir)).sort(), ['alias', 'panel.json', 'source.json']);
});
