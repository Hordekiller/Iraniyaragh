import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export function metrics(report) {
  if (report?.runtimeError || report?.audits?.['http-status-code']?.score !== 1)
    throw new Error('Lighthouse navigation failed');
  const score = report.categories?.performance?.score;
  const values = [score, ...['largest-contentful-paint', 'cumulative-layout-shift', 'total-blocking-time', 'total-byte-weight']
    .map(id => report.audits[id]?.numericValue)];
  if (!values.every(v => Number.isFinite(v) && v >= 0) || score > 1 || !values[1] || !values[4])
    throw new Error('Missing or invalid performance data');
  return [score * 100, ...values.slice(1)];
}

export function evaluate(samples, strategy) {
  if (samples.length !== 3 || !['mobile', 'desktop'].includes(strategy)) throw new Error('Invalid sample set');
  const medians = samples[0].map((_, i) => samples.map(s => s[i]).sort((a,b) => a-b)[1]);
  const [score, lcp, cls, tbt, bytes] = medians;
  const mobile = strategy === 'mobile';
  return { medians, pass: score >= (mobile ? 75 : 85) && lcp <= (mobile ? 4000 : 2500) &&
    cls <= 0.1 && tbt <= (mobile ? 600 : 350) && bytes <= 4 * 1024 * 1024 };
}

async function pageSpeed(url, strategy) {
  const endpoint = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  endpoint.searchParams.set('url', url);
  endpoint.searchParams.set('strategy', strategy);
  for (const category of ['performance','accessibility','best-practices','seo'])
    endpoint.searchParams.append('category', category);
  const headers = process.env.PAGESPEED_API_KEY ? { 'X-Goog-Api-Key': process.env.PAGESPEED_API_KEY } : {};
  for (let i = 0; i < 3; i++) {
    const response = await fetch(endpoint, { headers, redirect: 'error', signal: AbortSignal.timeout(120000) });
    if (response.ok) return response.json();
    if (i === 2 || (response.status !== 429 && response.status < 500))
      throw new Error('PageSpeed HTTP ' + response.status);
    await sleep(10000 * (i + 1));
  }
}

async function main() {
  const live = process.argv[2] === 'live';
  const base = live ? 'https://iraniyaragh.com' : 'http://127.0.0.1:4173';
  const output = process.env.GITHUB_STEP_SUMMARY || 'performance.md';
  const log = line => { console.log(line); appendFileSync(output, line + '\n'); };
  mkdirSync('reports', { recursive: true });
  log(live ? '### Google PageSpeed Insights' : '### Lighthouse · median of three cold loads');
  log('|Page|Device|Speed|LCP ms|CLS|TBT ms|Bytes|Status|');
  log('|---|---|---:|---:|---:|---:|---:|---|');
  for (const route of ['/', '/catalog']) for (const strategy of ['mobile','desktop']) {
    const url = base + route;
    const samples = [];
    try {
      for (let i = 0; i < (live ? 1 : 3); i++) {
        const file = 'reports/' + (route.slice(1) || 'home') + '-' + strategy + '-' + i;
        let report;
        if (live) {
          const data = await pageSpeed(url, strategy);
          report = data.lighthouseResult;
          writeFileSync(file + '.json', JSON.stringify({
            url, strategy, categories: report.categories, metrics: metrics(report),
            field: data.loadingExperience?.metrics ?? null, origin: data.originLoadingExperience?.metrics ?? null,
          }));
        } else {
          const data = execFileSync('.github/performance/node_modules/.bin/lighthouse',
            [url, '--quiet', '--output=json', '--chrome-flags=--headless --disable-dev-shm-usage',
              ...(strategy === 'desktop' ? ['--preset=desktop'] : [])],
            { encoding: 'utf8', timeout: 100000, maxBuffer: 32 * 1024 * 1024 });
          report = JSON.parse(data);
          writeFileSync(file + '.json', data);
        }
        if (new URL(report.finalDisplayedUrl || report.finalUrl).origin !== base) throw new Error('Unexpected redirect');
        samples.push(metrics(report));
      }
      const {medians, pass} = live ? {medians: samples[0], pass: true} : evaluate(samples, strategy);
      log('|' + [route, strategy, ...medians.map(v => Number(v.toFixed(3))), live ? 'monitor' : pass ? 'pass' : 'fail'].join('|') + '|');
      if (!pass) process.exitCode = 1;
    } catch (error) {
      console.error(route, strategy, error.message.slice(0, 250));
      process.exitCode = 1;
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
