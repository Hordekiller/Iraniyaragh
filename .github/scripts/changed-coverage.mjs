import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

export function readCoverage(data, files = new Map(), branches = new Map()) {
  let current, currentBranches;
  let lines = 0;
  for (const row of data.split(/\r?\n/)) {
    if (row.startsWith('SF:')) {
      const file = row.slice(3);
      assert(
        !current && file && !file.startsWith('/') && !file.split('/').includes('..'),
        'Invalid LCOV file',
      );
      current = files.get(file) ?? new Map();
      files.set(file, current);
      currentBranches = branches.get(file) ?? new Map();
      branches.set(file, currentBranches);
    } else if (row.startsWith('BRDA:')) {
      const match = /^BRDA:([1-9]\d*,\d+,\d+),(-|-?\d+)$/.exec(row);
      assert(current && match, 'Invalid LCOV branch');
      // V8 can report negative counts. Only positive hits prove execution.
      const count = match[2] === '-' ? 0 : Number(match[2]);
      assert(Number.isSafeInteger(count), 'Invalid LCOV branch count');
      currentBranches.set(match[1], currentBranches.get(match[1]) || count > 0);
    } else if (row.startsWith('DA:')) {
      const match = /^DA:([1-9]\d*),(\d+)(?:,[^,]+)?$/.exec(row);
      assert(current && match && Number.isSafeInteger(+match[2]), 'Invalid LCOV line');
      const line = +match[1];
      current.set(line, current.get(line) || +match[2] > 0);
      lines++;
    } else if (row === 'end_of_record') {
      assert(current, 'Missing LCOV source');
      current = undefined;
    }
  }
  assert(!current && lines > 0, 'Empty or truncated LCOV');
  return files;
}

export function changedLines(diff) {
  const lines = new Set();
  for (const [, start, count] of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    for (let i = 0; i < Number(count ?? 1); i++) lines.add(Number(start) + i);
  }
  return lines;
}

export function assess(file, source, lines, hits, branches = new Map()) {
  if (!lines.size) return null;
  if (!hits?.size) {
    // Interfaces and type-only re-exports have no runtime lines to instrument.
    const { outputText } = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.Preserve,
        removeComments: true,
      },
    });
    if (/^(?:export\s*\{\s*\};?)?$/.test(outputText.trim())) return null;
    throw Error('Missing executable source from coverage: ' + JSON.stringify(file));
  }
  const measured = [...lines].filter((line) => hits.has(line));
  const covered = measured.filter((line) => hits.get(line)).length;
  const minimum = /^apps\/api\/src\/modules\/(access|audit|auth|payments)\//.test(file) ? 90 : 80;
  const relevant = [...branches].filter(([id]) => lines.has(Number(id.split(',')[0])));
  const taken = relevant.filter(([, hit]) => hit).length;
  return {
    covered,
    total: measured.length,
    taken,
    branches: relevant.length,
    minimum,
    pass: covered * 100 >= minimum * measured.length && taken * 100 >= minimum * relevant.length,
  };
}

export const shippingRehearsalReports = [
  'tariff-concurrency', 'document-review', 'financial-observation',
  'dynamic-candidate', 'tariff-review', 'dynamic-consumption',
];

// Each report is required; no absent or empty committed probe is silently ignored.
export function readShippingRehearsalCoverage(root, coverage, branches, read = readFileSync) {
  for (const probe of shippingRehearsalReports) {
    const report = read(root + 'rehearsal/' + probe + '/lcov.info', 'utf8');
    assert(/^DA:[1-9]\d*,[1-9]\d*(?:,|$)/m.test(report), 'Committed probe has no measured execution: ' + probe);
    readCoverage(report, coverage, branches);
  }
}

function main() {
  const base = process.env.BASE;
  assert(/^[a-f0-9]{40}$/.test(base) && !/^0+$/.test(base), 'Invalid base for coverage');
  const git = (...args) =>
    execFileSync('git', ['--literal-pathspecs', ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const diff = ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--diff-filter=AMT'];
  const files = git(...diff, '--name-only', '-z', base, 'HEAD', '--', 'apps').split('\0');
  const reports = new Map();
  for (const app of ['api', 'admin', 'web']) {
    const root = 'apps/' + app + '/coverage/';
    const branches = new Map();
    const coverage = readCoverage(readFileSync(root + 'lcov.info', 'utf8'), new Map(), branches);
    if (app === 'api') {
      readCoverage(readFileSync(root + 'integration/lcov.info', 'utf8'), coverage, branches);
      readShippingRehearsalCoverage(root, coverage, branches);
    }
    reports.set(app, { coverage, branches });
  }
  const summary = [
    '### Changed line and branch coverage',
    '|Application|Changed runtime files|Covered lines|Measured lines|Taken branches|Measured branches|Below minimum|',
    '|---|---:|---:|---:|---:|---:|---:|',
  ];
  for (const [app, { coverage, branches }] of reports) {
    let checked = 0,
      covered = 0,
      total = 0,
      taken = 0,
      branchCount = 0,
      failures = 0;
    for (const file of files) {
      if (
        !file.startsWith('apps/' + app + '/src/') ||
        !/\.[jt]sx?$/.test(file) ||
        /\.(?:d|test|spec|integration-spec)\.[jt]sx?$/.test(file) ||
        file.includes('/__tests__/')
      )
        continue;
      const lines = changedLines(git(...diff, '--unified=0', base, 'HEAD', '--', file));
      const result = assess(
        file,
        readFileSync(file, 'utf8'),
        lines,
        coverage.get(file.slice(('apps/' + app + '/').length)),
        branches.get(file.slice(('apps/' + app + '/').length)),
      );
      if (!result) continue;
      checked++;
      covered += result.covered;
      total += result.total;
      taken += result.taken;
      branchCount += result.branches;
      if (!result.pass) {
        failures++;
        console.error(
          JSON.stringify(file),
          result.covered,
          '/',
          result.total,
          'changed lines and',
          result.taken,
          '/',
          result.branches,
          'branches covered. Minimum',
          result.minimum + '%',
        );
        process.exitCode = 1;
      }
    }
    summary.push('|' + [app, checked, covered, total, taken, branchCount, failures].join('|') + '|');
  }
  console.log(summary.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
