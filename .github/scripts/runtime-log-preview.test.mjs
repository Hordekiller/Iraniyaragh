import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const script = new URL('../../scripts/deploy/runtime-log-preview.sh', import.meta.url).pathname;

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'runtime-log-preview-'));
  t.after(() => rmSync(root, { recursive: true }));
  const mock = join(root, 'docker');
  const count = join(root, 'count');
  writeFileSync(mock, `#!/usr/bin/env node
const fs = require('node:fs');
const [contextFlag, context, command, ...args] = process.argv.slice(2);
const mode = process.env.TEST_MODE;
if (contextFlag !== '--context' || context !== 'default') process.exit(10);
if (command === 'context' && args[0] === 'inspect') {
  console.log(mode === 'remote' ? 'ssh://test-only' : 'unix:///var/run/docker.sock');
} else if (command === 'info') {
  console.log('json-file');
} else if (command === 'ps' && args.includes('--all') && args.includes('label=com.docker.compose.project=iranyaragh')) {
  if (mode === 'missing') process.exit(0);
  console.log('a'.repeat(64));
  if (mode !== 'changed' || !fs.existsSync(process.env.COUNT)) console.log('b'.repeat(64));
  fs.writeFileSync(process.env.COUNT, 'seen');
} else if (command === 'container' && args[0] === 'inspect') {
  const [, , template] = args;
  if (!template.includes('max-size') || template.includes('json .HostConfig.LogConfig}}') ||
    template.includes('LogPath') || template.includes('Config.Env')) process.exit(11);
  const project = mode === 'wrong-project' ? 'another' : 'iranyaragh';
  console.log(JSON.stringify({project, service:'web', driver:'json-file', maxSize:'10m', maxFiles:'3', compress:''}));
  console.log(JSON.stringify({project, service:'postgres', driver:'journald', maxSize:'synthetic-sensitive-value'}));
} else process.exit(12);
`, { mode: 0o700 });

  return (mode = 'healthy', options = {}) => {
    return spawnSync(script, options.args ?? ['iranyaragh'], {
      encoding: 'utf8',
      env: {
        ...process.env, PATH: root + ':' + process.env.PATH,
        DOCKER_HOST: options.host ?? '', DOCKER_CONTEXT: '', TEST_MODE: mode,
        COUNT: count + '-' + mode,
      },
    });
  };
}

test('reports allowlisted container rotation metadata separately from the daemon default', (t) => {
  const run = setup(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-sensitive-value/);
  assert.deepEqual(JSON.parse(result.stdout), {
    project: 'iranyaragh',
    daemonDefaultDriver: 'json-file',
    retentionVerified: false,
    services: [
      { service: 'postgres', driver: 'journald', reportedRotation: { maxSize: null, maxFiles: null, compress: null } },
      { service: 'web', driver: 'json-file', reportedRotation: { maxSize: '10m', maxFiles: '3', compress: null } },
    ],
  });
});

test('rejects a remote endpoint, bad project, empty inventory and inconsistent snapshots', (t) => {
  const run = setup(t);
  for (const [mode, message] of [
    ['remote', 'local Docker Unix socket'],
    ['missing', 'no containers matched'],
    ['wrong-project', 'cannot verify container logging metadata'],
    ['changed', 'inventory changed during capture'],
  ]) {
    const result = run(mode);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, new RegExp(message));
  }
  assert.match(run('healthy', { args: ['Bad Project'] }).stderr, /expected one Compose project name/);
  assert.match(run('healthy', { host: 'tcp://test-only' }).stderr, /explicit Docker host/);
});
