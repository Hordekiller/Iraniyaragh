#!/usr/bin/env node
/**
 * Runtime asset policy for the storefront.
 *
 * The web shell stays self-hosted except for the operator-approved Enamad
 * verification image and the consent-gated GA4 tag on public pages. Vazirmatn
 * is self-hosted (see public/fonts/); the dedicated optional AMP story runtime is scoped to its document.
 * Other remote assets and CSS imports fail.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentToInspect } from './runtime-asset-content.mjs';

const ROOTS = ['src', 'public', 'index.html'];
const REMOTE_URL_SRC = /https?:\/\/[^\s"'<>)\]}]*/g;
const REMOTE_CSS_IMPORT = /@import\s+url\([^)]*\/\//;
const BINARY_EXT = new Set(['woff2', 'woff', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'avif']);

/**
 * Outbound links are user navigation, not runtime asset fetches (navigating
 * to an `<a href>` happens only on click and never ships a resource request
 * from the page itself). These domains are permitted as link destinations
 * only; anything else must stay self-hosted so the page issues zero remote
 * resource requests.
 */
const NAVIGATION_ONLY_DOMAINS = ['instagram.com'];

// These exact, public seal URLs were supplied by the operator. This exception
// is scoped to the footer; other hosts, paths, seals and source files stay denied.
const ENAMAD_FOOTER_URLS = new Set([
  'https://trustseal.enamad.ir/?id=8119011&Code=rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3',
  'https://trustseal.enamad.ir/logo.aspx?id=8119011&Code=rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3',
]);
// These literals configure server-only API/local development origins. They are
// not browser assets; every other URL in these files remains subject to policy.
const SERVER_CONFIG_URLS = new Map([
  [fileURLToPath(new URL('../src/server/catalog.ts', import.meta.url)), new Set(['http://127.0.0.1:4000'])],
  // Isolated test-environment article fixture: a citation link rendered as text, never loaded as an asset.
  [fileURLToPath(new URL('../src/server/blog-fixture.ts', import.meta.url)), new Set(['https://example.com/source'])],
  [fileURLToPath(new URL('../src/server/policy.ts', import.meta.url)), new Set(['http://localhost:3000'])],
]);
const ENAMAD_FOOTER_FILE = fileURLToPath(new URL('../src/components/layout/SiteFooter.tsx', import.meta.url));
// The only exception for the authenticated operator flow: one official launch
// SDK on the credential-free landing document, never in the data-bearing panel.
const OPERATOR_LAUNCH = fileURLToPath(new URL('../src/app/bale/operator/route.ts', import.meta.url));
const BALE_BRIDGE = 'https://tapi.bale.ai/miniapp.js';
// Web Stories are opt-in standalone AMP documents, never storefront shell assets.
const STORY_RENDERER = fileURLToPath(new URL('../src/server/web-story.ts', import.meta.url));
const STORY_ROUTE = fileURLToPath(new URL('../src/app/stories/[id]/route.ts', import.meta.url));
const AMP_STORY_RUNTIME = new Set(['https://cdn.ampproject.org/v0.js','https://cdn.ampproject.org/v0/amp-story-1.0.js','https://cdn.ampproject.org/v0/amp-video-0.1.js']);
const ANALYTICS_TRACKER_FILE = fileURLToPath(new URL('../src/components/analytics/AnalyticsTracker.tsx', import.meta.url));
const ANALYTICS_TAG_URL = 'https://www.googletagmanager.com/gtag/js?id=G-ERHW21LZXZ';

function remoteUrls(file, content) {
  const matches = [];
  let bridge = false;
  const re = new RegExp(REMOTE_URL_SRC.source, 'g');
  let match = null;
  while ((match = re.exec(content)) !== null) {
    if (!bridge && file === OPERATOR_LAUNCH && match[0] === BALE_BRIDGE) {
      bridge = true;
      continue;
    }
    if (SERVER_CONFIG_URLS.get(file)?.has(match[0])) continue;
    if (file === STORY_RENDERER && AMP_STORY_RUNTIME.has(match[0])) continue;
    if (file === STORY_ROUTE && ['https://cdn.ampproject.org','https://cdn.ampproject.org;'].includes(match[0])) continue;
    if (file === ENAMAD_FOOTER_FILE && ENAMAD_FOOTER_URLS.has(match[0])) continue;
    if (file === ANALYTICS_TRACKER_FILE && match[0] === ANALYTICS_TAG_URL) continue;
    if (!NAVIGATION_ONLY_DOMAINS.some(domain => match[0].includes(domain))) {
      matches.push(match[0]);
    }
  }
  return matches;
}

function collectFiles(target) {
  const stat = statSync(target);
  if (!stat.isDirectory()) return [target];
  const files = [];
  for (const entry of readdirSync(target)) {
    const full = join(target, entry);
    if (statSync(full).isDirectory()) files.push(...collectFiles(full));
    else files.push(full);
  }
  return files;
}

function isTestSource(file) {
  return file.includes('/src/test/') || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
}

const violations = [];
for (const root of ROOTS) {
  const target = fileURLToPath(new URL(`../${root}`, import.meta.url));
  for (const file of collectFiles(target)) {
    if (isTestSource(file)) continue;
    if (BINARY_EXT.has(file.split('.').pop().toLowerCase())) continue;
    const content = contentToInspect(file, readFileSync(file, 'utf8'));
    for (const url of remoteUrls(file, content)) {
      violations.push(`  - ${file}: remote asset URL reference (${url})`);
    }
    if (REMOTE_CSS_IMPORT.test(content)) violations.push(`  - ${file}: remote CSS @import`);
  }
}

if (violations.length > 0) {
  console.error('Runtime asset policy violations:');
  console.error(violations.join('\n'));
  process.exit(1);
}

console.log('Runtime asset policy passed: only the approved Enamad seal, consent-gated Analytics tag, isolated Bale launch bridge and standalone AMP story runtime may be remote.');
