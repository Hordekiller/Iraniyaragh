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

// Cold fixture Lighthouse samples at main 26ec1d05. The transfer limits
// allow roughly 20–25% headroom over the larger mobile or desktop baseline.
const transferBudgets = {
  '/': { scriptBytes: 400_000, imageBytes: 500_000 },
  '/catalog': { scriptBytes: 385_000, imageBytes: 410_000 },
};

export function labNetwork(report, requested) {
  const requests = report.audits?.['network-requests']?.details?.items;
  if (!Array.isArray(requests) || requests.length === 0) throw Error('Missing network request data');
  const target = new URL(requested);
  const values = { scriptBytes: 0, imageBytes: 0, homeRscRequests: 0 };
  for (const request of requests) {
    const url = new URL(request.url);
    if (url.origin === target.origin && url.pathname === '/' && url.searchParams.has('_rsc'))
      values.homeRscRequests++;
    if (request.resourceType !== 'Script' && request.resourceType !== 'Image') continue;
    if (!Number.isSafeInteger(request.transferSize) || request.transferSize < 0)
      throw Error('Missing or invalid network transfer data');
    if (request.resourceType === 'Script') values.scriptBytes += request.transferSize;
    else values.imageBytes += request.transferSize;
  }
  if (!values.scriptBytes || !values.imageBytes) throw Error('Missing script or image transfer');
  return values;
}

export function evaluateLabNetwork(samples, route) {
  if (samples.length !== 3 || !Object.hasOwn(transferBudgets, route))
    throw Error('Invalid network sample set');
  const limits = { ...transferBudgets[route], ...(route === '/catalog' && { homeRscRequests: 0 }) };
  const medians = {};
  for (const metric of ['scriptBytes', 'imageBytes', 'homeRscRequests']) {
    const values = samples.map(sample => sample[metric]);
    if (!values.every(value => Number.isSafeInteger(value) && value >= 0))
      throw Error('Invalid network metric ' + metric);
    medians[metric] = values.sort((a, b) => a - b)[1];
  }
  const pass = Object.entries(limits).every(([metric, limit]) => medians[metric] <= limit);
  return { medians, pass };
}

// Keep network strings, URLs and diagnostics out of persisted evidence.
export function pageSpeedEvidence(data, url, strategy) {
  const report = data?.lighthouseResult;
  const values = metrics(report).map(Number);
  const scores = {};
  for (const category of ['performance', 'accessibility', 'best-practices', 'seo']) {
    const score = report.categories[category]?.score;
    if (!Number.isFinite(score) || score < 0 || score > 1) throw Error('Invalid ' + category + ' score');
    scores[category] = Math.round(score * 100);
  }
  function percentiles(experience) {
    const result = {};
    for (const key of ['LARGEST_CONTENTFUL_PAINT_MS', 'INTERACTION_TO_NEXT_PAINT', 'CUMULATIVE_LAYOUT_SHIFT_SCORE']) {
      const value = experience?.metrics?.[key]?.percentile;
      result[key] = Number.isFinite(value) && value >= 0 ? Number(value) : null;
    }
    return result;
  }
  const field = data.loadingExperience;
  return { url, strategy, scores, metrics: values, measuredAt: new Date().toISOString(),
    page: field?.origin_fallback || field?.originFallback ? null : percentiles(field),
    origin: percentiles(data.originLoadingExperience) };
}

export function checkDestination(report, requested) {
  const final = new URL(report.finalDisplayedUrl || report.finalUrl);
  const target = new URL(requested);
  if (final.origin !== target.origin || final.pathname.replace(/\/$/, '') !== target.pathname.replace(/\/$/, ''))
    throw Error('Unexpected redirect');
}

async function pageSpeed(url, strategy) {
  const endpoint = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  endpoint.searchParams.set('url', url);
  endpoint.searchParams.set('strategy', strategy);
  for (const category of ['performance','accessibility','best-practices','seo'])
    endpoint.searchParams.append('category', category);
  const headers = process.env.PAGESPEED_API_KEY ? { 'X-Goog-Api-Key': process.env.PAGESPEED_API_KEY } : {};
  for (let i = 0; i < 3; i++) {
    let response;
    try {
      response = await fetch(endpoint, { headers, redirect: 'error', signal: AbortSignal.timeout(120000) });
    } catch {
      if (i === 2) throw Error('PageSpeed network error or timeout');
      await sleep(10000 * (i + 1));
      continue;
    }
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
  const liveRows = [];
  const networkRows = [];
  for (const route of ['/', '/catalog']) for (const strategy of ['mobile','desktop']) {
    const url = base + route;
    const samples = [];
    const networkSamples = [];
    try {
      for (let i = 0; i < (live ? 1 : 3); i++) {
        const file = 'reports/' + (route.slice(1) || 'home') + '-' + strategy + '-' + i;
        let report;
        if (live) {
          const data = await pageSpeed(url, strategy);
          report = data.lighthouseResult;
          checkDestination(report, url);
          const result = pageSpeedEvidence(data, url, strategy);
          writeFileSync(file + '.json', JSON.stringify(result, null, 2));
          liveRows.push([route, strategy, result.scores.accessibility, result.scores['best-practices'], result.scores.seo]);
        } else {
          const data = execFileSync('.github/performance/node_modules/.bin/lighthouse',
            [url, '--quiet', '--output=json', '--chrome-flags=--headless --disable-dev-shm-usage',
              ...(strategy === 'desktop' ? ['--preset=desktop'] : [])],
            { encoding: 'utf8', timeout: 100000, maxBuffer: 32 * 1024 * 1024 });
          report = JSON.parse(data);
          checkDestination(report, url);
          writeFileSync(file + '.json', data);
          networkSamples.push(labNetwork(report, url));
        }

        samples.push(metrics(report));
      }
      const {medians, pass} = live ? {medians: samples[0], pass: true} : evaluate(samples, strategy);
      log('|' + [route, strategy, ...medians.map(v => Number(v.toFixed(3))), live ? 'monitor' : pass ? 'pass' : 'fail'].join('|') + '|');
      if (!pass) process.exitCode = 1;
      if (!live) {
        const result = evaluateLabNetwork(networkSamples, route);
        const { scriptBytes, imageBytes, homeRscRequests } = result.medians;
        networkRows.push([route, strategy, scriptBytes, imageBytes, homeRscRequests, result.pass ? 'pass' : 'fail']);
        if (!result.pass) process.exitCode = 1;
      }
    } catch (error) {
      log('|' + [route, strategy, '—', '—', '—', '—', '—', 'error'].join('|') + '|');
      console.error(route, strategy, error.message.slice(0, 250));
      process.exitCode = 1;
    }
  }
  if (networkRows.length) {
    log('\n|Cold fixture|Device|JS bytes|Image bytes|Home RSC requests|Status|');
    log('|---|---|---:|---:|---:|---|');
    for (const values of networkRows) log('|' + values.join('|') + '|');
  }
  if (liveRows.length) {
    log('\n|Page|Device|Accessibility|Best practices|SEO|');
    log('|---|---|---:|---:|---:|');
    for (const values of liveRows) log('|' + values.join('|') + '|');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
