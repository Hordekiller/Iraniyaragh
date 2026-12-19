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
  const annotations = [...source.matchAll(/@(?:retrofit2[.]http[.])?(GET|PUT|DELETE|PATCH|POST|HEAD|OPTIONS|HTTP)\b/g)];
  for (const annotation of annotations) {
    const name = annotation[1];
    const rest = source.slice(annotation.index + annotation[0].length);
    const args = /^\s*\(([^)]*)\)/.exec(rest)?.[1] ?? '';
    const method = name === 'HTTP' ? /\bmethod\s*=\s*"([A-Z]+)"/.exec(args)?.[1] : name;
    const path = name === 'HTTP' ? /\bpath\s*=\s*"([^"]+)"/.exec(args)?.[1] : /^\s*"([^"]+)"\s*$/.exec(args)?.[1];
    assert(method && path, 'Unverified Retrofit annotation in ' + file + '. Extend contract discovery.');
    const route = normalize('/' + path.split('?')[0]);
    const key = method + ' ' + route;
    if (!routes.get(route)?.[method.toLowerCase()]) missing.push(key);
    checked.add(key);
  }
}
assert.deepEqual(missing, [], 'Android routes absent from OpenAPI: ' + missing.join(', '));
for (const key of ['POST /orders/{}/pay', 'POST /checkout', 'GET /orders/{}', 'DELETE /customers/me/projects/{}']) assert(checked.has(key), key);
console.log('Verified ' + checked.size + ' Android methods and paths against the API contract.');
