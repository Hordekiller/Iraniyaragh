import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertScope, base, repository } from './scope.mjs';

const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted',
  GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: 'pull_request' };
const head = 'a'.repeat(40);
const event = { pull_request: { number: 737, head: { ref: 'integration/dec27-six-feature-candidate',
  sha: head, repo: { full_name: repository } }, base: { ref: 'main', sha: base, repo: { full_name: repository } } } };

test('accepts only the checked-out candidate for the intended hosted PR', () => {
  assert.doesNotThrow(() => assertScope(env, event, head));
  assert.throws(() => assertScope(env, event, 'b'.repeat(40)));
  for (const patch of [{ GITHUB_ACTIONS: 'false' }, { RUNNER_ENVIRONMENT: 'self-hosted' },
    { GITHUB_EVENT_NAME: 'pull_request_target' }, { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_REPOSITORY: 'fork/Iraniyaragh' }]) {
    assert.throws(() => assertScope({ ...env, ...patch }, event, head));
  }
});

test('rejects forks, alternate PRs, invalid refs and stale base revisions', () => {
  for (const change of [
    pr => { pr.number = 725; },
    pr => { pr.head.repo.full_name = 'fork/Iraniyaragh'; },
    pr => { pr.head.ref = 'release/commerce-final'; },
    pr => { pr.head.sha = 'a'; },
    pr => { pr.base.ref = 'staging'; },
    pr => { pr.base.sha = head; },
  ]) {
    const other = structuredClone(event);
    change(other.pull_request);
    assert.throws(() => assertScope(env, other, head));
  }
});
