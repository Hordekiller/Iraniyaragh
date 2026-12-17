import { expect, test, type APIResponse } from '@playwright/test';

// Exercise the real edge, Next route handlers and API. The request client does
// not evaluate scripts: no SDK, provider, customer session or bot is contacted.
const origin = `https://127.0.0.1:${process.env.NGINX_E2E_HTTPS_PORT ?? 8443}`;
const launch = `${origin}/bale/operator`;
const panel = `${launch}/panel`;
const appOrigin = process.env.PUBLIC_WEB_ORIGIN || 'https://iraniyaragh.example';
const header = (res: APIResponse, name: string) =>
  res.headersArray().filter(h => h.name.toLowerCase() === name).map(h => h.value);

function protectedDocument(res: APIResponse, type: 'launch' | 'panel') {
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('text/html');
  expect(header(res, 'x-bale-operator-document')).toEqual([]);
  expect(header(res, 'x-frame-options')).toEqual([]);
  expect(header(res, 'set-cookie')).toEqual([]);
  expect(header(res, 'strict-transport-security')).toEqual(['max-age=31536000']);
  expect(header(res, 'x-content-type-options')).toEqual(['nosniff']);
  expect(header(res, 'cache-control')).toEqual(['private, no-store']);
  expect(header(res, 'referrer-policy')).toEqual([type === 'launch' ? 'same-origin' : 'no-referrer']);
  expect(header(res, 'x-robots-tag')).toEqual(['noindex, nofollow, noarchive']);
  const policies = header(res, 'content-security-policy');
  expect(policies.length).toBeGreaterThan(0);
  for (const policy of policies) {
    const directives = policy.split(';').map(d => d.trim());
    expect(directives).toContain('frame-ancestors https://*.bale.ai');
    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval/);
    if (type === 'panel') expect(policy).not.toContain('tapi.bale.ai');
  }
  expect(policies.join(' ')).toContain("default-src 'none'");
  expect(policies.join(' ')).toContain("worker-src 'none'");
  expect(policies.join(' ')).toContain(type === 'launch' ? "connect-src 'none'" : "connect-src 'self'");
  expect(policies.join(' ')).toContain(type === 'launch' ? "form-action 'self'" : "form-action 'none'");
}

test('Bale framing is restricted to the two successful TLS documents', async ({ request }) => {
  const opening = await request.get(launch, { maxRedirects: 0 });
  protectedDocument(opening, 'launch');
  expect(await opening.text()).toContain('https://tapi.bale.ai/miniapp.js');
  const shell = await request.post(panel, {
    headers: { Origin: appOrigin },
    form: { initData: 'synthetic' },
    maxRedirects: 0,
  });
  protectedDocument(shell, 'panel');
  expect(await shell.text()).not.toContain('tapi.bale.ai');
});

test('direct access, invalid forms, queries and wrong methods cannot acquire a frame exception', async ({ request }) => {
  const cases: [APIResponse, number][] = [
    [await request.get(panel, { maxRedirects: 0 }), 405],
    [await request.get(launch + '?probe=synthetic', { maxRedirects: 0 }), 404],
    [await request.post(launch, { maxRedirects: 0 }), 405],
    [await request.post(panel, { form: { initData: 'synthetic' }, headers: { Origin: 'https://example.invalid' }, maxRedirects: 0 }), 403],
    [await request.post(panel, { form: { initData: 'x'.repeat(32769) }, headers: { Origin: appOrigin }, maxRedirects: 0 }), 413],
  ];
  for (const [res, status] of cases) {
    expect(res.status()).toBe(status);
    expect(header(res, 'x-frame-options')).toEqual(['DENY']);
    expect(res.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(header(res, 'cache-control')).toEqual(['private, no-store']);
    expect(header(res, 'strict-transport-security')).toEqual(['max-age=31536000']);
  }
});

test('operator JSON and adjacent customer and admin routes retain frame protection', async ({ request }) => {
  for (const path of ['/', '/admin', '/api/v1/health/live', '/bale/operator/', '/bale/operator/panel/extra', '/api/v1/bale/operator/orders']) {
    const res = await request.get(origin + path, { maxRedirects: 0 });
    expect(header(res, 'x-frame-options'), path).toContain('DENY');
    expect(header(res, 'strict-transport-security'), path).toEqual(['max-age=31536000']);
    expect(header(res, 'content-security-policy').join(' '), path).not.toContain('*.bale.ai');
    if (path === '/api/v1/bale/operator/orders') {
      expect([401, 403, 404]).toContain(res.status());
      expect(header(res, 'cache-control')).toEqual(['private, no-store']);
      expect(header(res, 'set-cookie')).toEqual([]);
    }
  }
});

// Keep every browser request local/synthetic. Only the nginx origin on the
// loopback interface is contacted, even for the permitted parent and SDK.
for (const allowed of [true, false]) {
  test(`mobile Bale frame: ${allowed ? 'synthetic launch handoff' : 'unrelated ancestor blocked'}`, async ({ page, request }) => {
    const embed = allowed ? 'https://fixture.bale.ai' : 'https://not-bale.invalid';
    const localApp = 'https://panel.invalid';
    const probe = 'synthetic-only';
    const token = 'x'.repeat(43);
    const calls: string[] = [];
    const faults: string[] = [];
    await page.setViewportSize({ width: 360, height: 720 });
    page.on('pageerror', () => faults.push('script error'));
    await page.context().route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      calls.push(path);
      if (url.origin === embed && path === '/') {
        return route.fulfill({ contentType: 'text/html', body:
          `<style>*{margin:0}iframe{width:100%;height:100vh;border:0}</style><iframe src="${localApp}/bale/operator"></iframe>` });
      }
      if (url.href === 'https://tapi.bale.ai/miniapp.js') {
        return route.fulfill({ contentType: 'application/javascript', body:
          `window.Bale={WebApp:{ready(){},initData:"${probe}"}}` });
      }
      if (url.origin !== localApp || url.href.includes(probe) || url.href.includes(token)) {
        faults.push('unexpected origin or sensitive URL');
        return route.abort();
      }
      const headers = await req.allHeaders();
      if (req.method() !== 'GET' && headers.origin !== localApp) faults.push('invalid handoff origin');
      if (path.startsWith('/api/')) {
        if (headers.cookie) faults.push('cookies attached');
        if (path === '/api/v1/bale/operator/session' && req.method() === 'POST') {
          if (req.postDataJSON().initData !== probe || headers.authorization) faults.push('invalid launch');
          return route.fulfill({ json: { data: { slot: 1, token, expiresAt: new Date(Date.now() + 290000).toISOString() } } });
        }
        if (headers.authorization !== 'Bearer ' + token) faults.push('missing bearer token');
        if (path === '/api/v1/bale/operator/orders') {
          return route.fulfill({ json: { data: { items: [], page: 1, hasMore: false } } });
        }
        if (path === '/api/v1/bale/operator/session' && req.method() === 'DELETE') {
          return route.fulfill({ json: { data: { ok: true } } });
        }
        faults.push('unexpected API request');
        return route.abort();
      }
      // Replay the original form bytes on the real TLS vhost. The isolated Next
      // fixture enforces its own canonical PUBLIC_WEB_ORIGIN, not panel.invalid.
      const res = await request.fetch(origin + path + url.search, {
        method: req.method(), data: req.postDataBuffer() ?? undefined, maxRedirects: 0,
        headers: { 'Content-Type': headers['content-type'] || 'text/plain', ...(headers.origin ? { Origin: appOrigin } : {}) },
      });
      return route.fulfill({ response: res });
    });
    await page.goto(embed);
    expect(calls).toContain('/bale/operator');
    if (allowed) {
      const frame = page.frameLocator('iframe');
      await expect(frame.getByRole('button', { name: 'خروج', exact: true })).toBeVisible();
      await expect.poll(() => calls.includes('/api/v1/bale/operator/orders')).toBe(true);
      expect(calls.filter(path => path === '/miniapp.js')).toHaveLength(1);
      expect(await frame.locator('body').evaluate((body, [proof, key]) =>
        body.scrollWidth <= document.documentElement.clientWidth &&
        !body.outerHTML.includes(proof) && !body.outerHTML.includes(key), [probe, token])).toBe(true);
    } else {
      expect(calls).not.toContain('/miniapp.js');
      expect(calls).not.toContain('/bale/operator/panel');
      expect(calls.some(path => path.startsWith('/api/'))).toBe(false);
    }
    expect(faults).toEqual([]);
  });
}
