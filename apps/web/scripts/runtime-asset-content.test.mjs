import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { contentToInspect } from './runtime-asset-content.mjs';

const file = fileURLToPath(new URL('../src/pages/ProductPage.tsx', import.meta.url));
const robots = fileURLToPath(new URL('../public/robots.txt', import.meta.url));
const sitemap = fileURLToPath(new URL('../public/sitemap.xml', import.meta.url));
const html = fileURLToPath(new URL('../index.html', import.meta.url));

test('allows schema context and conditional availability identifiers only as metadata values', () => {
  const source = "const data = { '@context': 'https://schema.org', availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' };";
  assert.doesNotMatch(contentToInspect(file, source), /https?:\/\//);
});

test('allows stock vocabulary assigned to the availability metadata variable', () => {
  const source = "let availability; if (soldOut) availability = 'https://schema.org/OutOfStock'; else availability = 'https://schema.org/InStock';";
  assert.doesNotMatch(contentToInspect(file, source), /https?:\/\//);
  assert.doesNotMatch(contentToInspect(file, "const availability = 'https://schema.org/InStock'"), /https?:\/\//);
  assert.match(contentToInspect(file, "const image = 'https://schema.org/InStock'"), /https?:\/\//);
});

test('keeps identical schema URLs when used as runtime resources or executable calls', () => {
  for (const source of [
    '<img src="https://schema.org/InStock" />',
    "fetch('https://schema.org/InStock')",
    "const data = { availability: fetch('https://schema.org/InStock') };",
    "const data = { image: 'https://schema.org/InStock' };",
    "const data = { availability: 'https://cdn.example/image.png' };",
    "const data = { availability: fetch('https://schema.org/InStock') ? true : false };",
  ]) assert.match(contentToInspect(file, source), /https:\/\//);
});

test('does not exempt a JSX attribute named availability', () => {
  assert.match(contentToInspect(file, '<img availability="https://schema.org/InStock" />'), /https:\/\//);
});

test('allows valid inline JSON-LD while preserving a script resource URL', () => {
  const source = '<script type="application/ld+json" src="https://cdn.example/data.json">{"@context":"https://schema.org","url":"https://iraniyaragh.com"}</script>';
  const result = contentToInspect(html, source);
  assert.match(result, /https:\/\/cdn\.example\/data\.json/);
  assert.equal(result, '<script type="application/ld+json" src="https://cdn.example/data.json"></script>');
});

test('keeps malformed JSON-LD and executable script content inspected', () => {
  for (const source of [
    '<script type="application/ld+json">{"url":"https://cdn.example"</script>',
    '<script type="text/javascript">fetch("https://cdn.example")</script>',
    '<img src="https://iraniyaragh.com/brand/logo.png" />',
  ]) assert.match(contentToInspect(html, source), /https:\/\//);
});

test('allows only the canonical sitemap declaration in the shipped robots file', () => {
  assert.doesNotMatch(contentToInspect(robots, 'Sitemap: https://iraniyaragh.com/sitemap.xml\n'), /https:\/\//);
  assert.match(contentToInspect(file, 'Sitemap: https://iraniyaragh.com/sitemap.xml'), /https:\/\//);
  assert.match(contentToInspect(robots, 'Sitemap: https://iraniyaragh.com.evil.example/sitemap.xml'), /https:\/\//);
});

test('allows canonical sitemap locations but preserves offsite locations and resource URLs', () => {
  const result = contentToInspect(sitemap, '<url><loc>https://iraniyaragh.com/categories</loc><image>https://cdn.example/item.png</image></url><url><loc>https://other.example/</loc></url>');
  assert.equal(result, '<url><image>https://cdn.example/item.png</image></url><url><loc>https://other.example/</loc></url>');
  assert.match(result, /https:\/\/cdn\.example\/item\.png/);
  assert.match(result, /https:\/\/other\.example\//);
  assert.match(contentToInspect(file, '<loc>https://iraniyaragh.com/</loc>'), /https:\/\//);
});


test('allows schema variation vocabulary only in the variesBy metadata mapping', () => {
  const template = '`https://schema.org/${axis.attributeCode}`';
  assert.doesNotMatch(contentToInspect(file, 'const data = { variesBy: axes.map(axis => known ? ' + template + ' : axis.name) }'), /https?:\/\//);
  for (const source of [
    'const data = { image: axes.map(axis => ' + template + ') }',
    'const data = { variesBy: axes.map(axis => fetch(' + template + ')) }',
    'const url = ' + template,
  ]) assert.match(contentToInspect(file, source), /https?:\/\//);
});

test('merchant handoff allows only the guarded origin and explicit StartPay anchor', () => {
  const path = fileURLToPath(new URL('../src/server/android-payment-start.ts', import.meta.url));
  const origin = 'https://iraniyaragh.com';
  const gateway = 'https://payment.zarinpal.com/pg/StartPay/';
  const guard = "  if (match && location.origin === '" + origin + "') {";
  const link = "        link.href = '" + gateway + "' + authority";
  const allowed = guard + '\n' + link;
  assert.doesNotMatch(contentToInspect(path, allowed), /https:/);
  assert.match(contentToInspect(file, allowed), /https:/);
  for (const url of [origin, gateway]) {
    for (const load of ["fetch('" + url + "')", "img.src = '" + url + "'", "url(" + url + ")"]) {
      assert.ok(contentToInspect(path, allowed + '\n' + load).includes(url));
    }
  }
  for (const changed of [link.replace('link.href', 'location.href'), link + ' + input',
    link.replace('StartPay', 'other'), link.replace('payment.', 'sandbox.'), guard.replace('com', 'com.invalid')])
    assert.match(contentToInspect(path, changed), /https:/);
});


test('payment return permits only the fixed first-party navigation fallback', () => {
  const path = fileURLToPath(new URL('../src/server/android-payment-return.ts', import.meta.url));
  const href = 'https://iraniyaragh.com/app/payment-return';
  const allowed = "  const retryUrl = id === null ? null : new URL('" + href + "')";
  assert.doesNotMatch(contentToInspect(path, allowed), /https:/);
  assert.match(contentToInspect(file, allowed), /https:/);
  for (const load of ["fetch('" + href + "')", "img.src = '" + href + "'", allowed.replace('/app/payment-return', '/checkout'), allowed.replace('iraniyaragh.com', 'other.example'), allowed + '.href']) {
    assert.match(contentToInspect(path, allowed + '\n' + load), /https:/);
  }
});


test('allows only fixed official eNAMAD query templates on footer anchor and image', () => {
  const footer = fileURLToPath(new URL('../src/components/layout/SiteFooter.tsx', import.meta.url));
  const link = '<a href={`https://trustseal.enamad.ir/?${sealQuery}`} />';
  const image = '<img src={`https://trustseal.enamad.ir/logo.aspx?${sealQuery}`} />';
  assert.doesNotMatch(contentToInspect(footer, link + image), /https:/);
  assert.match(contentToInspect(file, link + image), /https:/);
  for (const invalid of [
    image.replace('trustseal.enamad.ir', 'other.example.org'),
    image.replace('logo.aspx', 'tracking.aspx'),
    image.replace('sealQuery', 'userUrl'),
    image.replace('${sealQuery}', '${sealQuery}&tracking=1'),
    image.replace('<img', '<script'),
    link.replace('href', 'src'),
    'fetch(`https://trustseal.enamad.ir/logo.aspx?${sealQuery}`)',
  ]) assert.match(contentToInspect(footer, invalid), /https:/);
});
