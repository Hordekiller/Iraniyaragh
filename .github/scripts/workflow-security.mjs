import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Both completed-run consumers check out the trusted default branch SHA.
// Metrics has no write permissions. Publication additionally verifies main,
// job identities and the exact attempt before reading its own build artifacts.
// A single changed byte invalidates the review. Never trust a path alone.
const reviewed = new Map([
  ['.github/workflows/metrics.yml', '7fac9b6060ecfa6dd9374243de4b456f9073110e702b4d16b6c1a10540b79b45'],
  [
    '.github/workflows/publish-images.yml',
    '90d2022fbd11ef5d010ddf4349128f9eaa1459eec21a2669ad1d053f69b64aee',
  ],
]);

export function validateScan(status, findings, read = readFileSync) {
  assert(Array.isArray(findings), 'Invalid zizmor report');
  assert.equal(status, 14, 'Expected the two reviewed high-severity trigger notices');
  const remaining = new Map(reviewed);
  for (const finding of findings) {
    const location = finding.locations.at(-1).symbolic;
    const path = location.key.Local?.verbatim_path;
    assert.equal(finding.ignored, false);
    assert.equal(finding.ident, 'dangerous-triggers');
    assert.equal(finding.determinations.severity, 'High');
    assert.deepEqual(location.route.route, [{ Key: 'on' }, { Key: 'workflow_run' }]);
    assert(remaining.has(path), 'Unexpected or duplicate workflow trigger');
    assert.equal(
      createHash('sha256').update(read(path)).digest('hex'),
      remaining.get(path),
      'Completed-run consumer changed. Review its trust boundary before renewing the digest.',
    );
    remaining.delete(path);
  }
  assert.equal(remaining.size, 0, 'Incomplete scan of completed-run consumers');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const scan = spawnSync(
    process.argv[2],
    [
      '--offline',
      '--no-config',
      '--no-ignores',
      '--collect=all',
      '--min-severity',
      'medium',
      '--format=json',
      '.github/workflows',
      '.github/actions',
    ],
    { encoding: 'utf8', timeout: 90000, maxBuffer: 8 * 1024 * 1024 },
  );
  if (scan.error) throw scan.error;
  if (scan.stderr) console.error(scan.stderr);
  const results = JSON.parse(scan.stdout);
  for (const finding of results) {
    const pos = finding.locations.at(-1);
    console.log(
      JSON.stringify([
        finding.ident,
        finding.determinations.severity,
        pos.symbolic.key.Local?.verbatim_path,
        pos.concrete.location.start_point.row + 1,
      ]),
    );
  }
  validateScan(scan.status, results);
  console.log('Only the two byte-identical reviewed workflow_run triggers were found.');
}
