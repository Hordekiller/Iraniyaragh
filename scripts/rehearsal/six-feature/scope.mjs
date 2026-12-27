import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const repository = 'Hordekiller/Iraniyaragh';
export const base = '38a27bbdb6b31edf2565f9c98ad9a2b2dae68769';

export function assertScope(env, event, checkoutHead) {
  const pr = event?.pull_request;
  if (env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      env.GITHUB_EVENT_NAME !== 'pull_request' || env.GITHUB_REPOSITORY !== repository ||
      pr?.number !== 737 || pr.head?.repo?.full_name !== repository ||
      pr.head.ref !== 'integration/dec27-six-feature-candidate' ||
      pr.base?.repo?.full_name !== repository || pr.base.ref !== 'main' || pr.base.sha !== base ||
      !/^[a-f0-9]{40}$/u.test(pr.head.sha ?? '') || pr.head.sha === base || checkoutHead !== pr.head.sha) {
    throw new Error('Rehearsal requires the exact same-repository #737 head and approved main base on a hosted GitHub runner.');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const head = git('rev-parse', 'HEAD');
  assertScope(process.env, JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')), head);
  console.log('Verified rehearsal candidate', head, 'and base', base);
}
