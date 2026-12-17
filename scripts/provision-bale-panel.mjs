// Run offline as the service uid. No network, stdout, environment secret, or secret in argv.
import { constants } from 'node:fs';
import { link, lstat, open, unlink } from 'node:fs/promises';
import { createHmac, randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';

function assert(condition) {
  if (!condition) throw new Error('Rejected configuration.');
}

function ownerOnly(stat, mode) {
  return stat.uid === process.getuid() && (stat.mode & 0o777) === mode;
}

function numeric(id) {
  return typeof id === 'string' && /^[1-9][0-9]{0,15}$/u.test(id) && Number.isSafeInteger(Number(id));
}

async function derive(path) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    assert(stat.isFile() && ownerOnly(stat, 0o600) && stat.size >= 1 && stat.size <= 4096);
    const bytes = Buffer.alloc(4097);
    assert((await fd.read(bytes, 0, bytes.length, 0)).bytesRead === stat.size);
    const source = JSON.parse(bytes.subarray(0, stat.size).toString('utf8'));
    assert(Object.keys(source).length === 4 && source.botUsername === 'Iraniyaragh_bot' &&
      numeric(source.botId) && typeof source.token === 'string' && source.token.length <= 200 &&
      /^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/u.test(source.token) &&
      Array.isArray(source.operators) && source.operators.length === 2);
    const operators = source.operators.map(item => {
      assert(Object.keys(item).length === 2 && numeric(item.senderId) && numeric(item.chatId));
      return { senderId: item.senderId, chatId: item.chatId };
    });
    assert(operators[0].senderId !== operators[1].senderId && operators[0].chatId !== operators[1].chatId);
    return JSON.stringify({
      botUsername: source.botUsername,
      verificationKeyHex: createHmac('sha256', 'WebAppData').update(source.token).digest('hex'),
      operators,
    });
  } finally { await fd.close(); }
}

async function provision(input, directory) {
  assert(process.argv.length === 4 && isAbsolute(input) && isAbsolute(directory));
  const destination = await lstat(directory);
  assert(destination.isDirectory() && ownerOnly(destination, 0o700));
  const data = await derive(input);
  const target = join(directory, 'panel.json');
  const temp = join(directory, '.pending-' + randomUUID());
  const fd = await open(temp, 'wx', 0o600);
  try {
    try {
      await fd.writeFile(data, 'utf8');
      await fd.sync();
    } finally { await fd.close(); }
    // Same-directory hard link publishes a complete file and refuses any overwrite.
    await link(temp, target);
  } finally { await unlink(temp); }
}

try {
  await provision(process.argv[2], process.argv[3]);
} catch {
  process.stderr.write('Panel provisioning failed. Check source, uid, modes and a fresh destination.\n');
  process.exitCode = 1;
}
