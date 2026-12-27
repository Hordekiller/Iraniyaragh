import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const SHA = /^[a-f0-9]{40}$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH = 'main';
const CI_FILE = 'ci.yml';
export const REQUIRED = Object.freeze({
  [CI_FILE]: Object.freeze(['quality', 'unit', 'database', 'build', 'sonar', 'e2e',
    'browser (1)', 'browser (2)', 'browser (3)', 'browser (4)', 'security', 'coverage', 'performance', 'required']),
  'production-audit.yml': Object.freeze(['production-audit']),
  'android-ci.yml': Object.freeze(['android', 'emulator']),
  // Managed default setup has a dynamic path, not a YAML workflow file.
  'codeql': Object.freeze(['Analyze (actions)', 'Analyze (javascript-typescript)']),
});

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const sameRepository = (value, repo) =>
  typeof value === 'string' && value.toLowerCase() === repo.toLowerCase();
const positive = value => Number.isSafeInteger(value) && value > 0;

function runMatches(run, repo, sha, file) {
  return positive(run?.id) && positive(run.run_attempt) &&
    sameRepository(run.repository?.full_name, repo) &&
    sameRepository(run.head_repository?.full_name, repo) &&
    run.event === (file === 'codeql' ? 'dynamic' : 'push') && run.head_branch === BRANCH && run.head_sha === sha &&
    run.path === (file === 'codeql' ? 'dynamic/github-code-scanning/codeql' : '.github/workflows/' + file);
}

export function resolveCandidate({ eventName, event, repo, ref, sha }) {
  check(REPOSITORY.test(repo ?? '') && sameRepository(event?.repository?.full_name, repo),
    'Unrecognized repository in event.');
  if (eventName === 'workflow_dispatch') {
    check(ref === 'refs/heads/main' && SHA.test(sha ?? ''), 'Dispatch requires an exact main SHA.');
    return { sha, ciRun: undefined };
  }
  const run = event?.workflow_run;
  check(eventName === 'workflow_run' && event?.action === 'completed' &&
        SHA.test(run?.head_sha ?? '') && runMatches(run, repo, run.head_sha, CI_FILE) &&
        run.status === 'completed' && run.conclusion === 'success', 'Untrusted or unsuccessful upstream CI event.');
  return { sha: run.head_sha, ciRun: { id: run.id, attempt: run.run_attempt } };
}

export async function verifyEvidence(get, repo, { sha, ciRun }) {
  check(REPOSITORY.test(repo ?? '') && SHA.test(sha ?? ''), 'Invalid release identity.');
  const base = '/repos/' + repo;
  const head = async () => (await get(base + '/git/ref/heads/main')).object?.sha;
  check(await head() === sha, 'Candidate is not the current main tip.');
  const waiting = [];
  const evidence = [];
  for (const [file, names] of Object.entries(REQUIRED)) {
    const target = file === 'codeql' ? '346750535/runs?event=dynamic' : file + '/runs?event=push';
    const list = await get(base + '/actions/workflows/' + target + '&branch=main&head_sha=' + sha + '&per_page=100');
    check(Array.isArray(list.workflow_runs) && list.total_count === list.workflow_runs.length, 'Incomplete workflow evidence: ' + file);
    if (list.workflow_runs.length === 0) {
      waiting.push(file + ': missing');
      continue;
    }
    check(list.workflow_runs.every(run => runMatches(run, repo, sha, file)), 'Workflow identity mismatch: ' + file);
    check(new Set(list.workflow_runs.map(run => run.id)).size === list.workflow_runs.length, "Ambiguous workflow evidence: " + file);
    const [run] = [...list.workflow_runs].sort((a, b) => b.id - a.id);
    if (file === CI_FILE && ciRun) {
      check(run.id === ciRun.id && run.run_attempt === ciRun.attempt, 'Upstream CI event is no longer the latest attempt.');
    }
    if (run.status !== 'completed') {
      waiting.push(file + ': not complete');
      continue;
    }
    check(run.conclusion === 'success', 'Workflow did not succeed: ' + file);
    const response = await get(base + '/actions/runs/' + run.id + '/jobs?filter=latest&per_page=100');
    check(Array.isArray(response.jobs) && response.total_count === response.jobs.length, 'Incomplete job evidence: ' + file);
    for (const name of names) {
      const matches = response.jobs.filter(job => job.name === name);
      check(matches.length === 1, 'Missing or ambiguous required job: ' + file + '/' + name);
      const [job] = matches;
      check(job.run_id === run.id && job.head_sha === sha &&
        job.status === 'completed' && job.conclusion === 'success',
      'Required job did not succeed for this SHA: ' + file + '/' + name);
    }
    // A rerun can start between the list and jobs calls; recheck the actual attempt.
    const current = await get(base + '/actions/runs/' + run.id);
    check(runMatches(current, repo, sha, file) && current.id === run.id &&
      current.run_attempt === run.run_attempt && current.status === 'completed' &&
      current.conclusion === 'success', 'Workflow attempt changed during verification: ' + file);
    evidence.push({ file, id: run.id, attempt: run.run_attempt });
  }
  check(await head() === sha, 'Main changed during verification.');
  return { evidence, waiting };
}

async function main() {
  const { GITHUB_EVENT_NAME, RELEASE_EVENT, GITHUB_REPOSITORY, GITHUB_REF, GITHUB_SHA,
    GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, GH_TOKEN } = process.env;
  check(Boolean(GH_TOKEN && RELEASE_EVENT), 'Missing read-only release verification context.');
  const repo = GITHUB_REPOSITORY;
  const candidate = resolveCandidate({ eventName: GITHUB_EVENT_NAME, event: JSON.parse(RELEASE_EVENT),
    repo, ref: GITHUB_REF, sha: GITHUB_SHA });
  check(candidate.sha === GITHUB_SHA && GITHUB_REF === 'refs/heads/main', 'Trigger is stale or outside main.');
  if (process.env.EXPECTED_RELEASE_SHA) {
    check(process.env.EXPECTED_RELEASE_SHA === candidate.sha, 'Publication SHA differs from gate output.');
  }
  async function get(path) {
    const response = await fetch('https://api.github.com' + path, {
      headers: { accept: 'application/vnd.github+json', authorization: 'Bearer ' + GH_TOKEN,
        'x-github-api-version': '2022-11-28' },
      redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    check(response.ok, 'GitHub evidence API returned HTTP ' + response.status + '.');
    return response.json();
  }
  const attempts = process.env.EXPECTED_RELEASE_SHA ? 1 : 13;
  for (let i = 0; i < attempts; i++) {
    const { evidence, waiting } = await verifyEvidence(get, repo, { ...candidate, sha: GITHUB_SHA });
    if (!waiting.length) {
      if (process.env.RELEASE_EVIDENCE && JSON.stringify(evidence) !== process.env.RELEASE_EVIDENCE) {
        throw new Error('Required workflow attempts changed since authorization.');
      }
      if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, 'evidence=' + JSON.stringify(evidence) + '\n');
      const lines = ['### Main release checks verified', '', 'Commit: `' + candidate.sha + '`',
        ...evidence.map(({ file, id, attempt }) =>
          '- ' + file + ': [run ' + id + '](https://github.com/' + repo + '/actions/runs/' + id + '), attempt ' + attempt), ''];
      if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
      if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, 'sha=' + candidate.sha + '\n');
      console.log('Release authorization verified for ' + candidate.sha);
      return;
    }
    console.log('Waiting for required evidence: ' + waiting.join(', '));
    if (i + 1 < attempts) await sleep(20_000);
  }
  throw new Error('Required release evidence is still missing or pending; no images were authorized.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('Release blocked: ' + error.message);
    process.exitCode = 1;
  });
}
