import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const builder = fileURLToPath(new URL('./build-images.sh', import.meta.url));

function exercise(t, event, fail = '', pdfSmoke) {
  const pdf = pdfSmoke !== undefined;
  const cwd = mkdtempSync(join(tmpdir(), 'image-check-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const stub = (name, script) =>
    writeFileSync(join(cwd, name), '#!/bin/bash\nset -eu\n' + script, {
      mode: 0o700,
    });
  stub(
    'docker',
    'case "$1" in buildx) exit 0 ;; save) echo "$2" ;; *) exit 2 ;; esac',
  );
  stub(
    'trivy',
    `
    if [[ "$4" == --format && "$5" == cyclonedx ]]; then
      echo '{}' > "$7"
      exit 0
    fi
    echo "$*" >> scans
    if [[ "$*" == *" iy-local/$FAIL:fixture" ]]; then exit 1; fi
  `,
  );
  if (pdf) {
    mkdirSync(join(cwd, '.github/scripts'), { recursive: true });
    stub('.github/scripts/check-pdf-runtime.sh', 'test -s scans; [[ "$PDF_SMOKE" == pass ]]');
  }
  const result = spawnSync('bash', [builder], {
    cwd,
    env: {
      PATH: cwd + ':/usr/bin:/bin',
      RUNNER_TEMP: cwd,
      GROUP: pdf ? 'pdf-render-worker' : 'api',
      PDF_SMOKE: pdfSmoke ?? '',
      GITHUB_SHA: 'fixture',
      GITHUB_REPOSITORY: 'test/store',
      GITHUB_EVENT_NAME: event,
      FAIL: fail,
    },
    timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, fail || pdfSmoke === 'fail' ? 1 : 0, result.stderr.toString());
  const scans = readFileSync(join(cwd, 'scans'), 'utf8').trim().split('\n');
  assert.deepEqual(
    scans,
    (pdf ? ['pdf-render-worker'] : ['api', 'api-migrate']).map(
      (name) =>
        'image --image-src docker --scanners vuln --severity HIGH,CRITICAL --exit-code 1 iy-local/' +
        name +
        ':fixture',
    ),
  );
  return readdirSync(join(cwd, 'bundle')).sort();
}

test('PR builds scan both targets without exporting images', (t) => {
  assert.deepEqual(exercise(t, 'pull_request'), [
    'api-migrate.cdx.json',
    'api.cdx.json',
  ]);
});

for (const name of ['api', 'api-migrate']) {
  test(
    'a failed ' + name + ' scan blocks release even if its sibling passes',
    (t) => {
      const files = exercise(t, 'workflow_run', name);
      assert(!files.includes(name + '.tar.gz'));
      assert(!files.includes(name + '.sha256'));
    },
  );
}

test('successful main builds export both images with SBOMs and checksums', (t) => {
  assert.deepEqual(
    exercise(t, 'workflow_run'),
    ['api-migrate', 'api'].flatMap((name) =>
      ['.cdx.json', '.sha256', '.tar.gz'].map((ext) => name + ext),
    ),
  );
});


test('PDF sandbox smoke must pass after scanning and before packaging', (t) => {
  assert.deepEqual(exercise(t, 'workflow_run', '', 'fail'), ['pdf-render-worker.cdx.json']);
  assert.deepEqual(exercise(t, 'workflow_run', '', 'pass'), [
    'pdf-render-worker.cdx.json',
    'pdf-render-worker.sha256',
    'pdf-render-worker.tar.gz',
  ]);
});
