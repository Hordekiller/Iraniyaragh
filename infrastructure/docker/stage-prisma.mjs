// Follow the installed pnpm links, including native engines and peer dependencies.
// Copy complete virtual-store entries to preserve their relative links.
import assert from 'node:assert/strict';
import { cpSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const output = process.argv[2];
const store = resolve('node_modules/.pnpm');
const pending = new Set();
function include(path) {
  const entry = relative(store, realpathSync(path)).split('/')[0];
  assert(
    entry && entry !== '..',
    'Expected a locked dependency in the pnpm virtual store',
  );
  pending.add(entry);
}
function dependencies(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isSymbolicLink()) include(path);
    else if (item.isDirectory() && item.name.startsWith('@'))
      dependencies(path);
  }
}
const cli = 'apps/api/node_modules/prisma';
include(cli);
const copy = (path) =>
  cpSync(path, join(output, path), { recursive: true, verbatimSymlinks: true });
copy(cli);
for (const entry of pending) {
  const path = join('node_modules/.pnpm', entry);
  dependencies(join(path, 'node_modules'));
  copy(path);
}
