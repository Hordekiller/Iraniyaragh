import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const normalize = path => path.replace(/\{[^}]+\}/g, '{}');
const { paths } = JSON.parse(readFileSync('apps/api/openapi.json', 'utf8'));
const routes = new Map(Object.entries(paths).map(([path, methods]) => [normalize(path), methods]));
const root = 'apps/mobile/app/src/main/java';
const checked = new Set();
const missing = [];
for (const file of readdirSync(root, { recursive: true }).filter(f => f.endsWith('.kt'))) {
  const source = readFileSync(root + '/' + file, 'utf8');
  for (const [, method, path] of source.matchAll(/@(GET|PUT|DELETE|PATCH|POST|HEAD)\("([^"]+)"\)/g)) {
    const route = normalize('/' + path.split('?')[0]);
    const key = method + ' ' + route;
    if (!routes.get(route)?.[method.toLowerCase()]) missing.push(key);
    checked.add(key);
  }
}
assert.deepEqual(missing, [], 'Android routes absent from OpenAPI: ' + missing.join(', '));
for (const key of ['POST /orders/{}/pay', 'POST /checkout', 'GET /orders/{}']) assert(checked.has(key), key);
console.log('Verified ' + checked.size + ' Android methods and paths against the API contract.');
