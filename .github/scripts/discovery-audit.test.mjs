import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { audit } from "./discovery-audit.mjs";

const origin = "https://example.com";
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const loc = urls => urls.map(url => `<loc>${origin}${url}</loc>`).join("");
function fixtures({ html, headers = {}, secondShard = false, responseStatus = 200, fourthBroken = false } = {}) {
  const url = `${origin}/products/test`;
  const meta = (property, content) => `<meta property="${property}" content="${content}">`;
  const crumbs = { "@type": "BreadcrumbList", itemListElement: [{ position: 1, name: "خانه", item: `${origin}/` }, { position: 2, name: "تست", item: url }] };
  const product = { "@type": "Product", name: "Isolated test", image: ["https://example.com/a.webp"], offers: { price: "9007199254740993", priceCurrency: "IRR" } };
  const page = html ?? `<!doctype html><html lang="fa" dir="rtl"><head><meta name="viewport" content="width=device-width"><title>تست | ایرانی یراق</title><meta name="description" content="توضیح کامل صفحهٔ آزمایشی برای بررسی قرارداد سئو در ایرانی یراق و ساختار داده."><link href="${url}" rel="canonical">${meta("og:title", "t")}${meta("og:description", "d")}${meta("og:url", url)}${meta("og:image", "https://example.com/a.png")}${meta("og:locale", "fa_IR")}${meta("og:site_name", "s")}${meta("og:type", "website")}<meta name="twitter:card" content="summary"><script type="application/ld+json">${JSON.stringify([product, crumbs])}</script></head><body><h1>تست</h1><p>${"متن آزمایشی صفحهٔ محصول برای بررسی. ".repeat(10)}</p></body></html>`;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.redirect, "error");
    const path = new URL(url).pathname;
    if (path === "/robots.txt") return new Response(`User-agent: *\nSitemap: ${origin}/sitemap.xml`, { headers: { "content-type": "text/plain" } });
    if (path === "/sitemap.xml") return new Response(`<sitemapindex>${loc(secondShard ? ["/one.xml.gz", "/two.xml.gz"] : ["/one.xml.gz"])}</sitemapindex>`, { headers: { "content-type": "application/xml" } });
    if (path.endsWith(".xml.gz")) return new Response(gzipSync(`<urlset>${loc(fourthBroken ? ["/products/test", "/products/test-2", "/products/test-3", "/products/test-4"] : ["/products/test"])}</urlset>`), { headers: { "content-type": "application/gzip" } });
    if (fourthBroken && path === "/products/test-4") return new Response("missing", { status: 404, headers: { "content-type": "text/html" } });
    assert.match(path, /^\/products\/test(?:-[23])?$/u);
    return new Response(page.replaceAll(`${origin}/products/test`, `${origin}${path}`), { status: responseStatus, headers: { "content-type": "text/html", ...headers } });
  };
}

test("audits actual gzip artifacts, canonical attribute order and a complete truthful offer", async () => {
  fixtures();
  assert.deepEqual(await audit(origin), { origin, sitemapShards: 1, sitemapUrls: 1, sampledPages: 1 });
});
test("rejects duplicate destinations across different shards", async () => {
  fixtures({ secondShard: true });
  await assert.rejects(audit(origin), /Duplicate URL/u);
});
test("rejects HTTP noindex even if HTML itself looks indexable", async () => {
  fixtures({ headers: { "x-robots-tag": "googlebot: noindex, follow" } });
  await assert.rejects(audit(origin), /noindex by HTTP header/u);
});
test("rejects noindex metadata regardless of attribute order or crawler name", async () => {
  for (const name of ["robots", "googlebot"]) {
    fixtures({ html: `<meta content="noindex, follow" name="${name}"><link href="${origin}/products/test" rel="canonical">` });
    await assert.rejects(audit(origin), /page is noindex/u);
  }
});
test("rejects a product missing all required commercial/review evidence", async () => {
  fixtures({ html: `<link href="${origin}/products/test" rel="canonical"><script type="application/ld+json">{"@graph":[{"@type":"Product","name":"Isolated test"}]}</script>` });
  await assert.rejects(audit(origin), /Incomplete Product/u);
});
test("still checks Product JSON-LD with whitespace and ignored attributes on an HTML script end tag", async () => {
  fixtures({ html: `<link href="${origin}/products/test" rel="canonical"><script type="application/ld+json">{"@type":"Product","name":"Isolated test"}</script\t\n bar>` });
  await assert.rejects(audit(origin), /Incomplete Product/u);
});
test("rejects missing, duplicate and conflicting canonical tags", async () => {
  for (const html of ["<h1>Test</h1>", `<link rel="canonical" href="${origin}/other">`, `<link rel="canonical" href="${origin}/products/test"><link rel="canonical" href="${origin}/products/test">`]) {
    fixtures({ html });
    await assert.rejects(audit(origin), /canonical/u);
  }
});
test("rejects partial success responses for sitemap destinations", async () => {
  fixtures({ responseStatus: 206 });
  await assert.rejects(audit(origin), /HTTP 206/u);
});
test("deep audit checks a broken destination beyond the routine sample", async () => {
  fixtures({ fourthBroken: true });
  assert.equal((await audit(origin)).sampledPages, 3);
  await assert.rejects(audit(origin, { allPages: true }), /HTTP 404/u);
});
