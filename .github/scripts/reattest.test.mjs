import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REQUIRED } from './release-eligibility.mjs';
import { images } from './release-manifest.mjs';
import { reattest, refresh } from './reattest.mjs';

const sha = 'a'.repeat(40);
const repo = 'Hordekiller/Iraniyaragh';
const original = {
  schema: 1, sha,
  images: Object.fromEntries(images.map((image,i) => [image,'sha256:' + String(i).repeat(64)])),
  evidence: Object.keys(REQUIRED).map((file,i) => ({ file, id: i+1, attempt: 1 })),
};
const scheduled = {id: 99, attempt: 1};
const evidence = [...original.evidence.slice(0,-1), { file: 'codeql', ...scheduled }];

test('only explicit forward CodeQL supersession can renew original evidence', () => {
  for (const index of [0,1,2,3]) {
    const changed = structuredClone(evidence);
    changed[index].attempt++;
    assert.throws(() => refresh(original,sha,changed,{},scheduled));
  }
  for (const id of [3,4]) assert.throws(() => refresh(original,sha,evidence,{}, {id,attempt:1}),/newer/);
  assert.throws(() => refresh({...original, reattestedFrom:{}},sha,evidence,{},scheduled),/original build/);
  assert.throws(() => refresh(original,'b'.repeat(40),evidence,{},scheduled));
});

function exercise(fault) {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(),'release-policy-'));
  const env = { GITHUB_SHA: sha, EXPECTED_RELEASE_SHA: sha, GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF:'refs/heads/main', GITHUB_REPOSITORY: repo, RUNNER_TEMP:dir,
    RELEASE_EVIDENCE:JSON.stringify(evidence), REATTEST:'50:2/99:1' };
  let checks = 0, tags = 0, signed = 0, verified = 0, blobs = 0;
  const execute = (cmd,...args) => {
    if (cmd === 'git') return sha;
    if (cmd === 'node') {
      assert.deepEqual(args,['.github/scripts/release-eligibility.mjs']);
      if (++checks === 3 && fault === 'late evidence') throw Error(fault);
      return;
    }
    if (cmd === 'gh' && args[0] === 'api') {
      if (args[1].includes('/artifacts?')) return JSON.stringify({
        total_count:fault === 'duplicate' ? 2 : 1, artifacts:[{ id:87, expired:fault === 'expired',
          name:'release-' + sha + '-2', workflow_run:{id:50,head_sha:sha} }] });
      const source = args[1].endsWith('/50');
      return JSON.stringify({ repository:{full_name:repo},head_repository:{full_name:repo},
        head_branch:'main',head_sha:sha,status:'completed',conclusion:fault === 'failed' ? 'failure' : 'success',
        ...(source ? {id:50,run_attempt:2,event:'workflow_run',path:'.github/workflows/publish-images.yml'} :
          { ...scheduled,run_attempt:1,event:'dynamic',name:fault === 'unscheduled' ? 'Push on main' : 'Scheduled',
            path:'dynamic/github-code-scanning/codeql' }) });
    }
    if (cmd === 'gh') {
      assert.deepEqual(args.slice(0,3),['run','download','50']);
      mkdirSync('original');
      const files = ['manifest.json',...images.map(i => i+'.cdx.json').sort()];
      const sums = files.map(file => {
        const data = file === 'manifest.json' ? JSON.stringify(original) : file;
        writeFileSync('original/'+file,data);
        return createHash('sha256').update(data).digest('hex')+'  '+file+'\n';
      }).join('');
      writeFileSync('original/SHA256SUMS',sums);
      if (fault === 'tamper') writeFileSync('original/api.cdx.json','changed');
      return;
    }
    if (cmd === 'docker') {
      assert.deepEqual(args.slice(0,3),['buildx','imagetools','inspect']);
      const image = images[tags++ % images.length];
      assert.equal(args[3],'ghcr.io/hordekiller/iranyaragh/'+image+':'+sha);
      if (fault === 'conflict' || (fault === 'late conflict' && tags > 6)) return 'Digest: sha256:'+'f'.repeat(64);
      return ('Digest: '+original.images[image]+'\n').repeat(fault === 'ambiguous' ? 2 : 1);
    }
    assert.equal(cmd,dir+'/cosign');
    if (args[0] === 'sign-blob') {
      assert.equal(verified,6);
      assert.equal(checks,2);
      signed++;
      return;
    }
    assert.equal(args[args.indexOf('--certificate-github-workflow-sha')+1],sha);
    if (args[0] === 'verify-blob') {
      assert.equal(args.at(-1), (++blobs === 1 ? 'original' : 'release')+'/SHA256SUMS');
      if (fault === 'signature') throw Error(fault);
      return;
    }
    assert.equal(args[0],'verify');
    const image = images[verified++];
    assert.equal(args.at(-1),'ghcr.io/hordekiller/iranyaragh/'+image+'@'+original.images[image]);
    if (fault === 'image signature') throw Error(fault);
  };
  try {
    process.chdir(dir);
    if (fault) {
      assert.throws(() => reattest(env,execute));
      assert.equal(signed, fault.startsWith('late') ? 1 : 0);
    } else {
      reattest(env,execute);
      const output = JSON.parse(readFileSync('release/manifest.json','utf8'));
      assert.deepEqual(output.images,original.images);
      assert.deepEqual(output.evidence,evidence);
      assert.equal(output.reattestedFrom.artifactId,87);
      assert.deepEqual([tags,checks,verified,blobs,signed],[12,3,6,2,1]);
    }
  } finally {
    process.chdir(cwd);
    rmSync(dir,{recursive:true,force:true});
  }
}
test('re-signs only the checksums and keeps every immutable digest', () => exercise());
for (const fault of ['duplicate','expired','failed','unscheduled','signature','tamper','image signature',
  'conflict','ambiguous','late conflict','late evidence']) {
  test('blocks artifact publication on '+fault, () => exercise(fault));
}

test('manual refresh has no image writer, rebuild, deployment or rollback path', () => {
  const workflow = readFileSync('.github/workflows/publish-images.yml','utf8');
  const job = workflow.split('\n  reattest:\n')[1];
  assert.match(job,/github.event_name == 'workflow_dispatch' && inputs.reattest != ''/);
  assert.match(job,/needs: authorize/);
  assert.match(job,/packages: read/);
  assert.doesNotMatch(job,/packages: write|promote\.sh|build-images|deploy\.sh|rollback|environment: production/);
  assert.match(workflow,/build:\n    if: github.event_name != 'workflow_dispatch' \|\| inputs.reattest == ''/);
});
