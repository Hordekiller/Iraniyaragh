import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import './newsletter-secret-guard.test.mjs';

const infrastructure = fileURLToPath(new URL('../../infrastructure/docker/', import.meta.url));
const before = '1111111111111111111111111111111111111111';
const after = '2222222222222222222222222222222222222222';

// Exercise the real Compose env_file/interpolation precedence, offline. These
// synthetic SHA values and the public example environment start no containers,
// read no private host configuration and contact no provider or sales database.
for (const [name, recorded, selected] of [
  ['upgrade', before, after],
  ['rollback', after, before],
]) {
  test(`${name}: runtime provenance equals the exact selected image despite the prior deployment record`, () => {
    const directory = mkdtempSync(join(tmpdir(), 'iranyaragh-compose-provenance-'));
    try {
      copyFileSync(join(infrastructure, 'compose.staging.yml'), join(directory, 'compose.yml'));
      copyFileSync(join(infrastructure, '.env.staging.example'), join(directory, '.env.staging'));
      appendFileSync(join(directory, '.env.staging'), `\nIMAGE_TAG=${recorded}\nAPP_VERSION=${recorded}\n`);
      let configuration;
      try {
        configuration = JSON.parse(execFileSync('docker', [
          'compose', '--env-file', join(directory, '.env.staging'),
          '-f', join(directory, 'compose.yml'), 'config', '--format', 'json',
        ], {
          encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024,
          env: { PATH: process.env.PATH, HOME: process.env.HOME, IMAGE_TAG: selected },
          stdio: ['ignore', 'pipe', 'pipe'],
        }));
      } catch {
        assert.fail('Offline Compose validation failed; Docker Compose is required. No raw configuration is printed.');
      }
      for (const service of ['api', 'media-worker', 'pdf-render-worker', 'migrate', 'media-bucket', 'admin', 'storefront', 'web']) {
        const value = configuration.services[service];
        assert.ok(value.image.endsWith(`:${selected}`), `${service}: exact image`);
        assert.equal(value.environment.IMAGE_TAG, selected, `${service}: runtime tag`);
        assert.equal(value.environment.APP_VERSION, selected, `${service}: diagnostic version`);
      }
      assert.equal(configuration.services.storefront.environment.API_INTERNAL_URL, 'http://api:4000');
      assert.equal(configuration.services.storefront.environment.PUBLIC_WEB_ORIGIN, 'https://iraniyaragh.com');
      assert.equal(configuration.services.storefront.environment.APP_ENVIRONMENT, 'staging');
      assert.equal(configuration.services.storefront.environment.DATABASE_URL, undefined);
      assert.equal(configuration.services.storefront.environment.SMS_IR_API_KEY, undefined);
      assert.equal(configuration.services.storefront.ports, undefined);
      assert.equal(configuration.services.web.depends_on.storefront.condition, 'service_healthy');
      assert.equal(configuration.services.api.environment.PAYMENT_PROVIDER_MODE, 'disabled');
      assert.equal(configuration.services.api.environment.SMS_PROVIDER_MODE, 'disabled');
      // ADR-0030: the worker's provenance is the PDF image, never the API image.
      assert.match(configuration.services['pdf-render-worker'].image, /iranyaragh\/pdf-render-worker:/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

test('signed digests cover the eight application services without changing the release identity', () => {
  const directory = mkdtempSync(join(tmpdir(), 'iy-compose-digests-'));
  const filter = fileURLToPath(new URL('./release-images.jq', import.meta.url));
  const targets = {api:'api', 'media-worker':'api', 'media-bucket':'api', migrate:'api-migrate',
    'pdf-render-worker':'pdf-render-worker', admin:'admin', storefront:'storefront', web:'web'};
  const images = Object.fromEntries([...new Set(Object.values(targets))].map((name,i) =>
    [name,'sha256:' + String(i+1).repeat(64)]));
  const render = (sha, values) => execFileSync('jq', ['-er','--arg','sha',after,'-f',filter], {
    encoding:'utf8', input:JSON.stringify({schema:1,sha,images:values}), stdio:['pipe','pipe','pipe'],
  });
  try {
    assert.throws(() => render(before,images));
    assert.throws(() => render(after,{...images,api:'latest'}));
    assert.throws(() => render(after,{...images,web:undefined}));
    copyFileSync(join(infrastructure,'compose.staging.yml'),join(directory,'compose.yml'));
    copyFileSync(join(infrastructure,'.env.staging.example'),join(directory,'.env.staging'));
    appendFileSync(join(directory,'images.yml'),render(after,images));
    const config = JSON.parse(execFileSync('docker', ['compose','--env-file','.env.staging',
      '-f','compose.yml','-f','images.yml','config','--format','json'], {
      cwd:directory, encoding:'utf8', timeout:15000,
      env:{PATH:process.env.PATH, HOME:process.env.HOME, IMAGE_TAG:after},
    }));
    for (const [service,name] of Object.entries(targets)) {
      assert.equal(config.services[service].image, 'ghcr.io/hordekiller/iranyaragh/' + name + '@' + images[name]);
      assert.equal(config.services[service].environment.APP_VERSION,after);
    }
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
});

test('newsletter credential is absent by default and scoped to API/media-worker in actual Compose resolution', () => {
  const directory = mkdtempSync(join(tmpdir(), 'iy-compose-newsletter-'));
  const privateEnv = join(directory, '.env.newsletter');
  const shared = join(directory, '.env.staging');
  const fixture = 'newsletter-fixture-private';
  const config = () => JSON.parse(execFileSync('docker', ['compose', '--env-file', shared, '-f', join(directory,'compose.yml'), 'config', '--format','json'], {
    cwd:directory, encoding:'utf8', timeout:15000, maxBuffer: 1024*1024,
    env:{PATH:process.env.PATH, HOME:process.env.HOME, IMAGE_TAG:after}, stdio:['ignore','pipe','pipe'],
  }));
  try {
    copyFileSync(join(infrastructure,'compose.staging.yml'),join(directory,'compose.yml'));
    copyFileSync(join(infrastructure,'.env.staging.example'),shared);
    for (const service of Object.values(config().services)) assert.ok(!service.environment?.NEWSLETTER_SMS_API_KEY);
    writeFileSync(privateEnv, 'NEWSLETTER_SMS_API_KEY='+fixture+'\n', { mode: 0o600 });
    // Defense in depth: even if shared input is accidentally populated, only
    // the intended services receive the private value. Deploy preflight refuses
    // any nonempty shared key independently; this test starts no containers.
    appendFileSync(shared,'\nNEWSLETTER_SMS_API_KEY=fixture-shared-refused\n');
    for (const [name, service] of Object.entries(config().services)) {
      if (['api','media-worker'].includes(name)) assert.ok(service.environment?.NEWSLETTER_SMS_API_KEY === fixture, name+': private key scope');
      else assert.ok(!service.environment?.NEWSLETTER_SMS_API_KEY, name+': no newsletter credential');
    }
  } finally { rmSync(directory, { recursive:true, force:true }); }
});
