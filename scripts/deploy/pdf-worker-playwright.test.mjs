import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Playwright only launches the browser revision it was released with. A package
// bump without the matching base image builds and starts cleanly, then fails
// every render with RENDER_UNAVAILABLE on the deployed host.
const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('the PDF worker base image matches the playwright package the API runs', () => {
  const version = JSON.parse(read('apps/api/package.json')).dependencies.playwright;
  assert.match(version, /^\d+\.\d+\.\d+$/, 'playwright must stay pinned to an exact version');
  const base = read('infrastructure/docker/pdf.Dockerfile').match(/^FROM mcr\.microsoft\.com\/playwright:v([\d.]+)-noble@sha256:[0-9a-f]{64} AS runtime-full$/m);
  assert.ok(base, 'the runtime stage must use a digest-pinned Playwright image');
  assert.equal(base[1], version);
});

test('the PDF build includes every API workspace dependency before install and compile', () => {
  const dependencies = JSON.parse(read('apps/api/package.json')).dependencies;
  const lines = read('infrastructure/docker/pdf.Dockerfile').split('\n');
  const install = lines.findIndex(line => line.includes('pnpm install --frozen-lockfile'));
  const compile = lines.findIndex(line => line.includes('pnpm --filter @iranyaragh/api build'));
  assert.ok(install >= 0 && compile > install, 'the PDF build must install dependencies before API compilation');
  for (const [name, version] of Object.entries(dependencies)) {
    if (!name.startsWith('@iranyaragh/') || version !== 'workspace:*') continue;
    const directory = `packages/${name.slice('@iranyaragh/'.length)}`;
    const manifest = lines.indexOf(`COPY ${directory}/package.json ${directory}/`);
    const source = lines.indexOf(`COPY ${directory} ${directory}`);
    assert.ok(manifest >= 0 && manifest < install, `${name} manifest must be present before pnpm install`);
    assert.ok(source > install && source < compile, `${name} source must be present before API compilation`);
  }
});

test('the PDF worker runs Chromium sandboxed under its seccomp profile', () => {
  assert.match(read('apps/api/src/modules/invoices/invoice-pdf-render.processor.ts'), /chromium\.launch\(\{[^}]*chromiumSandbox: true/);
  assert.match(read('infrastructure/docker/compose.staging.yml'), /pdf-render-worker:[\s\S]*?security_opt:\s+- seccomp=\$\{PDF_SECCOMP_PROFILE:-\/opt\/iranyaragh\/infrastructure\/docker\/chromium-seccomp\.json\}/);
  const profile = JSON.parse(read('infrastructure/docker/chromium-seccomp.json'));
  assert.equal(profile.defaultAction, 'SCMP_ACT_ERRNO');
});

test('image review and publication exercise the scanned PDF image before packaging', () => {
  const build = read('.github/scripts/build-images.sh');
  const scan = build.indexOf('--scanners vuln');
  const smoke = build.indexOf('bash .github/scripts/check-pdf-runtime.sh');
  const save = build.indexOf('docker save');
  assert.ok(scan >= 0 && smoke > scan && save > smoke);
  assert.match(build, /if \[\[ "\$name" == pdf-render-worker \]\]; then\s+bash \.github\/scripts\/check-pdf-runtime\.sh/);
  for (const name of ['image-check.yml', 'publish-images.yml']) {
    assert.match(read('.github/workflows/' + name), /run: bash \.github\/scripts\/build-images\.sh/);
  }
});
