import { appendFileSync } from 'node:fs';

const { GITHUB_REPOSITORY, GITHUB_STEP_SUMMARY, GH_TOKEN, TRACKED_RUN, TRACKED_ATTEMPT } = process.env;
if (![TRACKED_RUN, TRACKED_ATTEMPT].every(id => /^[1-9]\d*$/.test(id))) throw Error('Invalid run');
async function read(path) {
  const result = await fetch('https://api.github.com/repos/' + GITHUB_REPOSITORY + '/actions/' + path, {
    headers: { authorization: 'Bearer ' + GH_TOKEN }, redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  if (!result.ok) throw Error('Metrics API HTTP ' + result.status);
  return result.json();
}
// Only render literal workflow labels and conclusions in the trusted summary.
const labels = ['quality', 'unit', 'build', 'database', 'minio', 'browser-build (admin)',
  'browser-build (real)', 'browser-build (fixture)', 'browser (1)', 'browser (2)',
  'browser (3)', 'browser (4)', 'e2e', 'sonar', 'security', 'coverage', 'performance', 'required',
  'android', 'emulator', 'production', 'Authorize exact main release', 'build (api)',
  'build (admin)', 'build (storefront)', 'build (pdf-render-worker)', 'build (web)', 'publish'];
const outcomes = ['success', 'cancelled', 'failure', 'skipped', 'timed_out',
  'action_required', 'neutral', 'stale', 'startup_failure'];
const seconds = (a,b) => Math.max(0, Math.round((Date.parse(b)-Date.parse(a))/1000));
const run = await read('runs/' + TRACKED_RUN + '/attempts/' + TRACKED_ATTEMPT);
const { jobs, total_count } = await read('runs/' + TRACKED_RUN + '/attempts/' + TRACKED_ATTEMPT + '/jobs?per_page=100');
if (!jobs.length || jobs.length !== total_count) throw Error('Missing jobs');
const rows = ['### Run ' + TRACKED_RUN + ' · attempt ' + TRACKED_ATTEMPT,
  '|Job|Result|Queue (s)|Run (s)|','|---|---|---:|---:|'];
let runtime = 0;
for (const job of jobs) {
  const elapsed = job.started_at && job.completed_at ? seconds(job.started_at, job.completed_at) : 0;
  runtime += elapsed;
  const queue = job.created_at && job.started_at ? seconds(job.created_at, job.started_at) : '—';
  const name = labels.find(label => job.name === label) ?? 'Other job';
  const conclusion = outcomes.find(value => job.conclusion === value) ?? 'unknown';
  rows.push('|' + [name,conclusion,queue,elapsed].join('|') + '|');
}
const recent = await read('workflows/' + run.workflow_id + '/runs?status=completed&event=' + encodeURIComponent(run.event) + '&per_page=30');
if (!recent.workflow_runs.length) throw Error("No completed runs");
const count = recent.workflow_runs.filter(r => r.conclusion === 'success').length;
rows.push('', 'Total runner time ' + (runtime/60).toFixed(1) + ' minutes (excludes billing rounding).',
  'Last ' + recent.workflow_runs.length + ' completed runs of this event type included ' + count +
  ' successes (' + Math.round(100 * count / recent.workflow_runs.length) + '%).');
appendFileSync(GITHUB_STEP_SUMMARY,rows.join('\n')+'\n');
