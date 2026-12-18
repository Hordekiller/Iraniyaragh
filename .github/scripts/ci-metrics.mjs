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
  const name = job.name.replace(/[^\w ()./-]/g,'');
  rows.push('|' + [name,job.conclusion,queue,elapsed].join('|') + '|');
}
const recent = await read('workflows/' + run.workflow_id + '/runs?status=completed&event=' + encodeURIComponent(run.event) + '&per_page=30');
const count = recent.workflow_runs.filter(r => r.conclusion === 'success').length;
rows.push('', 'Total runner time ' + (runtime/60).toFixed(1) + ' minutes (excludes billing rounding).',
  'Last ' + recent.workflow_runs.length + ' completed runs of this event type included ' + count +
  ' successes (' + Math.round(100 * count / recent.workflow_runs.length) + '%).');
appendFileSync(GITHUB_STEP_SUMMARY,rows.join('\n')+'\n');
