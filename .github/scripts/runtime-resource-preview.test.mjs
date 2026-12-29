import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const preview = fileURLToPath(new URL('../../scripts/deploy/runtime-resource-preview.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'resource-preview-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const commandLog = join(root, 'commands');
  const flags = join(root, 'flags');
  const docker = join(root, 'docker');
  const dockerStub = [
    '#!/usr/bin/env node',
    'const fs = require("node:fs");',
    'const args = process.argv.slice(2);',
    'const mode = process.env.TEST_MODE;',
    'const flags = process.env.TEST_FLAGS;',
    'const idA = "a".repeat(64), idB = "b".repeat(64);',
    'const seen = fs.existsSync(flags) ? fs.readFileSync(flags, "utf8") : "";',
    'const mark = (value) => fs.appendFileSync(flags, value);',
    'const print = (value) => console.log(JSON.stringify(value));',
    'fs.appendFileSync(process.env.TEST_COMMANDS, JSON.stringify(args) + "\\n");',
    'if (args[0] !== "--context" || args[1] !== "default") process.exit(10);',
    'if (args[2] === "context" && args[3] === "inspect") {',
    '  console.log(mode === "remote" ? "ssh://test-only" : "unix:///var/run/docker.sock");',
    '} else if (args[2] === "container" && args[3] === "ls") {',
    '  if (!args.includes("label=com.docker.compose.project=iranyaragh") || args.includes("--all")) process.exit(11);',
    '  if (mode === "missing") process.exit(0);',
    '  if (mode === "oversized") { for (let i=0;i<65;i++) console.log(i.toString(16).padStart(64,"0")); process.exit(0); }',
    '  console.log(idA);',
    '  if (mode !== "changed" || !seen.includes("L")) console.log(idB);',
    '  mark("L");',
    '} else if (args[2] === "container" && args[3] === "inspect") {',
    '  const template = args[5];',
    '  if (!template.includes("NanoCpus") || template.includes("Config.Env") || template.includes("LogPath")) process.exit(12);',
    '  if (mode === "inspect-failed") { console.error("not-for-output"); process.exit(1); }',
    '  for (const [id, service] of [[idA,"api"],[idB,"postgres"]]) {',
    '    print({id,project:mode === "wrong-project" ? "elsewhere":"iranyaragh",',
    '      service:mode === "invalid-service" ? ["api"]:service,state:mode === "paused" || (mode === "paused-after" && seen.includes("I")) ? "paused":"running",',
    '      startedAt:mode === "restarted" && seen.includes("I") ? "2026-01-01T00:01:00Z":"2026-01-01T00:00:00.123456789Z",',
    '      restartCount:0,memoryBytes:service==="api" ? 0:536870912,nanoCpus:0,cpuQuota:0,cpuPeriod:0,pidsLimit:null,',
    '      private:"not-for-output"});',
    '  } mark("I");',
    '} else if (args[2] === "container" && args[3] === "stats") {',
    '  if (!args.includes("--no-stream") || !args.includes("--no-trunc") || !args.includes(idA) || !args.includes(idB)) process.exit(13);',
    '  for (const id of [idB, idA]) print({',
    '    id:mode==="duplicate"?idA:id,cpu:mode==="malformed"?"not-for-output":"105.25%",memory:"23.6MiB / 512MiB",',
    '    memoryPercent:"4.61%",blockIO:"61.4kB / 65.5kB",pids:"7",private:"not-for-output"});',
    '} else process.exit(14);',
  ].join('\n');
  writeFileSync(docker, dockerStub, { mode: 0o700 });
  return (mode = 'normal', overrides = {}) => {
    const key = mode + '-' + (overrides.host ? 'host' : 'default');
    const path = commandLog + key;
    const result = spawnSync(process.execPath, [preview, ...(overrides.args ?? ['iranyaragh'])], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: root + ':' + process.env.PATH,
        DOCKER_HOST: overrides.host ?? '',
        DOCKER_CONTEXT: overrides.context ?? '',
        TEST_MODE: mode,
        TEST_FLAGS: flags + key,
        TEST_COMMANDS: path,
      },
      timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout + result.stderr, /not-for-output/);
    return { ...result, commands: (() => { try { return readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } })() };
  };
}

test('reports only scoped limits and a single bounded Docker stats observation', (t) => {
  const run = fixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, 'running containers only');
  assert.match(report.observation, /not a capacity/);
  assert.equal(report.services.length, 2);
  assert.deepEqual(report.services[1], {
    service: 'postgres',
    restartCount: 0,
    configuredLimits: { memoryBytes: 536870912, nanoCpus: 0, cpuQuota: 0, cpuPeriod: 0, pidsLimit: null },
    observed: { cpuPercent: '105.25%', memoryUsageAndLimit: '23.6MiB / 512MiB', memoryPercent: '4.61%', cumulativeBlockIO: '61.4kB / 65.5kB', pids: 7 },
  });
  assert.equal(report.services[0].configuredLimits.memoryBytes, 0);
  assert.deepEqual(result.commands.map((cmd) => cmd.slice(2,4).join(' ')), [
    'context inspect', 'container ls', 'container inspect', 'container stats', 'container ls', 'container inspect',
  ]);
});

test('rejects explicit remote context before performing Docker commands', (t) => {
  const run = fixture(t);
  for (const options of [{ host:'tcp://test-only' }, { context:'remote' }, { args:['Bad project'] }]) {
    const result = run('normal', options);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.deepEqual(result.commands, []);
  }
});

test('rejects incomplete, mismatched, inconsistent or malformed data without leaking raw output', (t) => {
  const run = fixture(t);
  for (const [mode, reason] of [
    ['remote', 'local Docker Unix socket'],
    ['missing','no running containers'],
    ['oversized','oversized container inventory'],
    ['wrong-project','resource configuration'],
    ['invalid-service','resource configuration'],
    ['inspect-failed','resource configuration'],
    ['paused','resource configuration'],
    ['paused-after','resource configuration'],
    ['duplicate','resource measurements'],
    ['malformed','resource measurements'],
    ['changed','inventory changed'],
    ['restarted','start state changed'],
  ]) {
    const result = run(mode);
    assert.notEqual(result.status, 0, mode);
    assert.equal(result.stdout, '', mode);
    assert.match(result.stderr, new RegExp(reason), mode);
  }
});
