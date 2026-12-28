// Bounded, read-only observation of one local Compose project's running containers.
import { spawnSync } from 'node:child_process';

const idPattern = /^[a-f0-9]{64}$/;
const namePattern = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
const projectPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const percentPattern = /^[0-9]{1,10}(?:\.[0-9]{1,8})?%$/;
const size = '[0-9]{1,18}(?:\\.[0-9]{1,8})?\\s?(?:B|kB|[KMGTPE]i?B)';
const sizePairPattern = new RegExp('^' + size + ' / ' + size + '$');
const pidPattern = /^[0-9]{1,12}$/;
const startPattern = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z$/;
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;

class PreviewError extends Error {}

function requireValid(condition, message) {
  if (!condition) throw new PreviewError(message);
}

function engine(args, reason) {
  const result = spawnSync('docker', ['--context', 'default', ...args], {
    encoding: 'utf8',
    timeout: 7_000,
    killSignal: 'SIGKILL',
    maxBuffer: 128 * 1024,
    env: { ...process.env, LC_ALL: 'C' },
  });
  requireValid(!result.error && result.status === 0, reason);
  return result.stdout.trim();
}

function inventory(project) {
  const output = engine(
    ['container', 'ls', '--quiet', '--no-trunc', '--filter', 'label=com.docker.compose.project=' + project],
    'container inventory unavailable',
  );
  const ids = output ? output.split('\n').sort() : [];
  requireValid(ids.length > 0, 'no running containers matched the project');
  requireValid(
    ids.length <= 64 && ids.every((id) => idPattern.test(id)) && new Set(ids).size === ids.length,
    'invalid or oversized container inventory',
  );
  return ids;
}

function rows(output, ids, reason) {
  let values;
  try {
    values = output.split('\n').map((line) => JSON.parse(line));
  } catch {
    throw new PreviewError(reason);
  }
  requireValid(
    values.length === ids.length &&
      values.every((row) => row && typeof row === 'object' && typeof row.id === 'string' && idPattern.test(row.id)) &&
      values.map((row) => row.id).sort().join('\n') === ids.join('\n'),
    reason,
  );
  return values.sort((a, b) => a.id.localeCompare(b.id));
}

const inspectFormat =
  '{"id":{{json .Id}},"project":{{json (index .Config.Labels "com.docker.compose.project")}},' +
  '"service":{{json (index .Config.Labels "com.docker.compose.service")}},' +
  '"state":{{json .State.Status}},"startedAt":{{json .State.StartedAt}},"restartCount":{{json .RestartCount}},' +
  '"memoryBytes":{{json .HostConfig.Memory}},"nanoCpus":{{json .HostConfig.NanoCpus}},' +
  '"cpuQuota":{{json .HostConfig.CpuQuota}},"cpuPeriod":{{json .HostConfig.CpuPeriod}},' +
  '"pidsLimit":{{json .HostConfig.PidsLimit}}}';

function inspect(project, ids) {
  const reason = 'cannot verify container resource configuration';
  return rows(engine(['container', 'inspect', '--format', inspectFormat, ...ids], reason), ids, reason)
    .map((row) => {
      requireValid(
        row.project === project && typeof row.service === 'string' && namePattern.test(row.service) && row.state === 'running' &&
          typeof row.startedAt === 'string' && startPattern.test(row.startedAt) &&
          integer(row.restartCount) && integer(row.memoryBytes) && integer(row.nanoCpus) &&
          integer(row.cpuQuota, -1) && integer(row.cpuPeriod) &&
          (row.pidsLimit === null || integer(row.pidsLimit, -1)),
        reason,
      );
      return {
        id: row.id,
        service: row.service,
        startedAt: row.startedAt,
        restartCount: row.restartCount,
        configuredLimits: {
          memoryBytes: row.memoryBytes,
          nanoCpus: row.nanoCpus,
          cpuQuota: row.cpuQuota,
          cpuPeriod: row.cpuPeriod,
          pidsLimit: row.pidsLimit,
        },
      };
    });
}

const statsFormat =
  '{"id":{{json .ID}},"cpu":{{json .CPUPerc}},"memory":{{json .MemUsage}},' +
  '"memoryPercent":{{json .MemPerc}},"blockIO":{{json .BlockIO}},"pids":{{json .PIDs}}}';

function stats(ids) {
  const reason = 'cannot verify resource measurements';
  return rows(
    engine(['container', 'stats', '--no-stream', '--no-trunc', '--format', statsFormat, ...ids], reason),
    ids,
    reason,
  ).map((row) => {
    requireValid(
      [row.cpu, row.memory, row.memoryPercent, row.blockIO, row.pids].every((value) => typeof value === 'string') &&
        percentPattern.test(row.cpu) && sizePairPattern.test(row.memory) &&
        percentPattern.test(row.memoryPercent) && sizePairPattern.test(row.blockIO) &&
        pidPattern.test(row.pids),
      reason,
    );
    return {
      id: row.id,
      cpuPercent: row.cpu,
      memoryUsageAndLimit: row.memory,
      memoryPercent: row.memoryPercent,
      cumulativeBlockIO: row.blockIO,
      pids: Number(row.pids),
    };
  });
}

function preview(args) {
  requireValid(args.length === 1 && projectPattern.test(args[0]), 'expected one Compose project name');
  requireValid(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT, 'an explicit Docker host or context is configured');
  const project = args[0];
  const endpoint = engine(['context', 'inspect', 'default', '--format', '{{.Endpoints.docker.Host}}'], 'Docker endpoint unavailable');
  requireValid(/^unix:\/\/\/[^\r\n]{1,1024}$/.test(endpoint), 'expected a local Docker Unix socket');
  const ids = inventory(project);
  const before = inspect(project, ids);
  const observed = stats(ids);
  requireValid(inventory(project).join('\n') === ids.join('\n'), 'container inventory changed during capture');
  const after = inspect(project, ids);
  requireValid(JSON.stringify(before) === JSON.stringify(after), 'container configuration or start state changed during capture');

  return {
    project,
    capturedAt: new Date().toISOString(),
    scope: 'running containers only',
    observation: 'one sample; not a capacity or peak-load assessment',
    services: before.map((entry, index) => ({
      service: entry.service,
      restartCount: entry.restartCount,
      configuredLimits: entry.configuredLimits,
      observed: {
        cpuPercent: observed[index].cpuPercent,
        memoryUsageAndLimit: observed[index].memoryUsageAndLimit,
        memoryPercent: observed[index].memoryPercent,
        cumulativeBlockIO: observed[index].cumulativeBlockIO,
        pids: observed[index].pids,
      },
    })),
  };
}

try {
  process.stdout.write(JSON.stringify(preview(process.argv.slice(2))) + '\n');
} catch (error) {
  // Only the validation reason is allowed; never print Docker stdout/stderr or a stack trace.
  console.error('Runtime resource preview unavailable: ' + (error instanceof PreviewError ? error.message : 'unexpected measurement failure'));
  process.exitCode = 1;
}
