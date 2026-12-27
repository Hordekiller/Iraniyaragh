import assert from 'node:assert/strict';
import test from 'node:test';
import { REQUIRED, resolveCandidate, verifyEvidence } from './release-eligibility.mjs';

const repo = 'Owner/Store';
const sha = 'a'.repeat(40);
const otherSha = 'b'.repeat(40);
const base = '/repos/' + repo;
const branch = base + '/git/ref/heads/main';
const checks = Object.keys(REQUIRED);
const fixture = ({
  badRun, badJob, missing, duplicateJob, changedRef, changedAttempt, extraRun, truncated,
} = {}) => {
  const runs = Object.fromEntries(checks.map((file, i) => [file, {
    id: i + 10, run_attempt: 1, status: 'completed', conclusion: 'success',
    path: file === 'codeql' ? 'dynamic/github-code-scanning/codeql' : '.github/workflows/' + file, head_branch: 'main', head_sha: sha, event: file === 'codeql' ? 'dynamic' : 'push',
    repository: { full_name: repo }, head_repository: { full_name: repo },
  }]));
  let heads = 0;
  const get = async path => {
    if (path === branch) {
      heads++;
      return { object: { sha: changedRef && heads >= changedRef ? otherSha : sha } };
    }
    for (const [file, original] of Object.entries(runs)) {
      const run = { ...original, ...(badRun?.file === file ? badRun.values : {}) };
      const id = file === 'codeql' ? '346750535' : file;
      if (path.startsWith(base + '/actions/workflows/' + id + '/runs?')) {
        assert.match(path, new RegExp('event=' + original.event + '&branch=main&head_sha=' + sha));
        const workflow_runs = missing === file ? [] : [run];
        if (extraRun?.file === file) workflow_runs.push({ ...run, ...extraRun.values });
        return { total_count: workflow_runs.length + (truncated ? 1 : 0), workflow_runs };
      }
      if (path === base + '/actions/runs/' + original.id + '/jobs?filter=latest&per_page=100') {
        const jobs = REQUIRED[file].map(name => ({ name, head_sha: sha, run_id: original.id, status: 'completed', conclusion: 'success' }))
          .filter(job => !(badJob?.name === job.name && badJob.remove))
          .map(job => badJob?.name === job.name ? { ...job, ...badJob.values } : job);
        if (duplicateJob && file === 'ci.yml') jobs.push(jobs[0]);
        return { jobs, total_count: jobs.length };
      }
      if (path === base + '/actions/runs/' + original.id) {
        return changedAttempt === file ? { ...run, run_attempt: 2 } : run;
      }
    }
    throw new Error('Unexpected fixture API request: ' + path);
  };
  const inputs = { repo, eventName: 'workflow_run', ref: 'refs/heads/main', sha: otherSha,
    event: { action: 'completed', repository: { full_name: repo }, workflow_run: runs['ci.yml'] } };
  return { get, inputs };
};

test('promotes the upstream exact SHA, not workflow_run GITHUB_SHA', async () => {
  const { get, inputs } = fixture();
  const candidate = resolveCandidate(inputs);
  assert.deepEqual(candidate, { sha, ciRun: { id: 10, attempt: 1 } });
  const result = await verifyEvidence(get, repo, candidate);
  assert.deepEqual(result.waiting, []);
  assert.equal(result.evidence.length, checks.length);
});

test('manual retry on main uses the same evidence, and non-main dispatch is rejected', async () => {
  const { get, inputs } = fixture();
  const dispatch = { ...inputs, eventName: 'workflow_dispatch', sha };
  assert.equal((await verifyEvidence(get, repo, resolveCandidate(dispatch))).evidence.length, checks.length);
  assert.throws(() => resolveCandidate({ ...dispatch, ref: 'refs/heads/feature' }), /main/);
});

for (const [name, patch] of Object.entries({
  'PR event': { event: 'pull_request' },
  'fork run': { head_repository: { full_name: 'Other/Store' } },
  'wrong branch': { head_branch: 'feature' },
  'different workflow': { path: '.github/workflows/untrusted.yml' },
  'failed CI': { conclusion: 'failure' },
  'cancelled CI': { conclusion: 'cancelled' },
  'invalid SHA': { head_sha: 'unexpected' },
})) {
  test('rejects upstream ' + name, () => {
    const { inputs } = fixture();
    Object.assign(inputs.event.workflow_run, patch);
    assert.throws(() => resolveCandidate(inputs), /Untrusted/);
  });
}

for (const conclusion of ['failure', 'cancelled', 'skipped', 'neutral', 'timed_out', null]) {
  test('blocks a required job with conclusion ' + conclusion, async () => {
    const { get } = fixture({ badJob: { name: 'e2e', values: { conclusion } } });
    await assert.rejects(verifyEvidence(get, repo, { sha }), /Required job/);
  });
}

test('blocks absent, duplicate and wrong-SHA required jobs even if workflow is green', async () => {
  for (const data of [
    { badJob: { name: 'e2e', remove: true } },
    { duplicateJob: true },
    { badJob: { name: 'e2e', values: { head_sha: otherSha } } },
  ]) {
    const { get } = fixture(data);
    await assert.rejects(verifyEvidence(get, repo, { sha }), /required job/i);
  }
});

test('missing or pending evidence is not authorization; failed audit blocks', async () => {
  for (const data of [
    { missing: 'android-ci.yml' },
    { badRun: { file: 'android-ci.yml', values: { status: 'queued', conclusion: null } } },
  ]) {
    const { get } = fixture(data);
    assert.equal((await verifyEvidence(get, repo, { sha })).waiting.length, 1);
  }
  const { get } = fixture({ badRun: { file: 'production-audit.yml', values: { conclusion: 'failure' } } });
  await assert.rejects(verifyEvidence(get, repo, { sha }), /did not succeed/);
});

test('rejects incomplete responses, stale main and mid-verification main advance', async () => {
  for (const [data, error] of [[{ truncated: true }, /Incomplete/], [{ changedRef: 1 }, /current main/],
    [{ changedRef: 2 }, /Main changed/]]) {
    await assert.rejects(verifyEvidence(fixture(data).get, repo, { sha }), error);
  }
});

test('a newer pending run supersedes older success and an out-of-date triggering attempt cannot publish', async () => {
  const { get, inputs } = fixture({ extraRun: { file: 'ci.yml', values: { id: 99, status: 'in_progress', conclusion: null } } });
  await assert.rejects(verifyEvidence(get, repo, resolveCandidate(inputs)), /latest attempt/);
  assert.equal((await verifyEvidence(get, repo, { sha })).waiting.length, 1);
  const changed = fixture({ changedAttempt: 'ci.yml' });
  await assert.rejects(verifyEvidence(changed.get, repo, { sha }), /changed during/);
});

test('no shard, analysis, mobile or performance check can silently disappear', async () => {
  for (const name of Object.values(REQUIRED).flat()) {
    const { get } = fixture({ badJob: { name, remove: true } });
    await assert.rejects(verifyEvidence(get, repo, { sha }), /required job/i);
  }
});

test('release evidence requires the security scan, changed coverage and performance budgets even on a green run', async () => {
  for (const name of ['security', 'coverage', 'performance', 'sonar']) {
    for (const badJob of [{name, remove:true}, {name, values:{conclusion:'skipped'}}]) {
      const { get } = fixture({badJob});
      await assert.rejects(verifyEvidence(get, repo, {sha}), /required job/i);
    }
  }
});

test('scheduled CodeQL must be unique, complete and successful on this SHA', async () => {
  const extra = values => fixture({ extraRun: { file: 'codeql', values } }).get;
  await assert.rejects(verifyEvidence(extra({id:13}),repo,{sha}), /Ambiguous/);
  await assert.rejects(verifyEvidence(extra({id:99, conclusion:'failure'}),repo,{sha}), /did not succeed/);
  assert.equal((await verifyEvidence(extra({id:99, status:'queued'}),repo,{sha})).waiting.length,1);
  assert.equal((await verifyEvidence(fixture({missing:'codeql'}).get,repo,{sha})).waiting.length,1);
});
