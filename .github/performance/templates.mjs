import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const origin = 'http://127.0.0.1:4173';
const routes = {
  home: '/', catalog: '/catalog', category: '/categories/power-tools',
  product: '/products/ronix-2210-hammer-drill', guide: '/help/payment',
  cart: '/cart', checkout: '/checkout',
};
const budgets = {requests: 100, script: 650000, image: 3000000, font: 400000, total: 4194304};
const browser = await puppeteer.launch({executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome'});
const rows = [];
mkdirSync('reports', {recursive:true});
try {
  for (const [name, path] of Object.entries(routes)) {
    for (const width of [390, 1440]) {
      const context = await browser.createBrowserContext();
      try {
        const page = await context.newPage();
        await page.setViewport({width, height: 900, isMobile: width < 500});
        await page.setRequestInterception(true);
        const external = new Set();
        page.on('request', request => {
          const url = new URL(request.url());
          if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return request.continue();
          external.add(url.hostname);
          return request.abort();
        });
        const response = await page.goto(origin + path, {waitUntil: 'networkidle2', timeout: 30000});
        assert.equal(response?.status(), 200);
        // A labelled section has the implicit region role. The SSR preview is inert.
        const notice = 'section[aria-label="انتخاب آمار بازدید"]:not([inert])';
        await page.waitForSelector(`${notice} button:enabled`, {visible:true, timeout:12000});
        const choices = await page.$$eval(`${notice} button:enabled`, buttons =>
          buttons.filter(button => button.checkVisibility({visibilityProperty:true})).map(button => button.textContent.trim()));
        assert.deepEqual(choices, ['می‌پذیرم', 'رد می‌کنم'], 'Both analytics choices must be available');
        assert.equal(new URL(page.url()).pathname, path, 'Unexpected redirect');
        assert.equal(external.size, 0, 'Unexpected third party before consent');
        const values = await page.evaluate(async () => {
          await document.fonts.ready;
          const entries = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
          const sum = filter => entries.filter(filter).reduce((total,item) => total + item.transferSize,0);
          return {
            requests: entries.length, total:sum(() => true),
            script:sum(r => /\.js(\?|$)/i.test(r.name)),
            font:sum(r => /\.(woff2?|ttf|otf)(\?|$)/i.test(r.name)),
            image:sum(r => r.initiatorType === 'img' || /\.(webp|jpe?g|png|avif|svg|ico)(\?|$)/i.test(r.name)),
            overflow: document.documentElement.scrollWidth - innerWidth,
          };
        });
        const failures = Object.keys(budgets).filter(key => values[key] > budgets[key]);
        if (values.overflow > 1) failures.push('overflow');
        if (!values.script || !values.total) failures.push('missing transfer data');
        await page.screenshot({path: 'reports/' + name + '-' + width + '.png'});
        rows.push({name,width,...values,failures});
        if (failures.length) process.exitCode = 1;
      } catch (error) {
        console.error(name, width, error.message);
        process.exitCode = 1;
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  writeFileSync('reports/templates.json', JSON.stringify({budgets,rows},null,2));
  console.table(rows);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
    '### Cold template loads (bytes)', '|Page|Width|Requests|JS|Images|Fonts|Total|Over budget|',
    '|---|---:|---:|---:|---:|---:|---:|---|',
    ...rows.map(r => '|' + [r.name,r.width,r.requests,r.script,r.image,r.font,r.total,r.failures.join(', ') || '—'].join('|') + '|'),
  ].join('\n') + '\n');
}
