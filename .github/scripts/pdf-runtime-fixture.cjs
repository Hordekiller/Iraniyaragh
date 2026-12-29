const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const app = createRequire('/app/package.json');
const root = '/app/dist/src/modules/invoices/';
const { InvoicePdfRenderProcessor } = app(root + 'invoice-pdf-render.processor.js');
const { InvoicePdfAssetsProvider } = app(root + 'invoice-pdf-assets.js');
const { INVOICE_PDF_TEMPLATE_REVISION, INVOICE_PDF_PREVIOUS_REVISIONS } = app(root + 'invoice-pdf-template.js');
const { chromium } = app('playwright');

async function main() {
  assert(process.getuid() > 0);
  assert.match(fs.readFileSync('/proc/self/status', 'utf8'), /^Seccomp:\s+2$/m);
  const chrome = chromium.executablePath();
  assert(fs.statSync(require('node:path').join(require('node:path').dirname(chrome), 'chrome_sandbox')).mode & 0o4000);
  const assetsDir = '/app/assets';
  const assets = new InvoicePdfAssetsProvider(assetsDir);
  for (const revision of [...INVOICE_PDF_PREVIOUS_REVISIONS, INVOICE_PDF_TEMPLATE_REVISION]) assets.load(revision);

  const money = (amount) => ({ amount, currency: 'IRR' });
  const total = money('9007199254741062');
  const snapshot = {
    id: 'synthetic-only-document', orderId: 'synthetic-only-order', number: 'IRY-2026-000001',
    issuedAt: '2026-10-15T00:00:00.000Z',
    seller: {name: 'فروشندهٔ آزمایشی؛ سند ساختگی', address: 'نشانی ساختگی برای آزمون چاپ', contact: 'تماس آزمایشی'},
    buyerLabel: 'خریدار ساختگی آزمون PDF',
    address: {provinceCode:'THR',city:'تهران',address:'این نشانی صرفاً دادهٔ آزمون است',postalCode:'1234567890',recipient:'گیرندهٔ ساختگی',mobile:'test-destination'},
    shipping: {title:'تحویل حضوری آزمایشی'},
    taxPolicy: {treatment:'INCLUSIVE',rateBps:0,exemptionReason:null,shippingTaxable:false},
    quote: {subtotal:total,discount:money('0'),shipping:money('0'),netAmount:total,tax:money('0'),total},
    lines: Array.from({length:70}, (_,i) => {
      const value = money(i ? '1' : '9007199254740993');
      return {
        sku:'SYNTHETIC-' + (i + 1),
        title:i ? 'لولای آرام‌بند آزمایشی — کالای ساختگی برای آزمون قلم و چاپ' : '<img src="https://external.invalid/private" onerror="alert(1)">',
        quantity:1,unitPrice:value,discount:money('0'),netAmount:value,tax:money('0'),total:value,
      };
    }),
  };

  const identity = {
    jobId:'synthetic-job', leaseVersion:2, attempts:1, documentId:snapshot.id,
    documentPayloadHash:'a'.repeat(64), templateRevision:INVOICE_PDF_TEMPLATE_REVISION,
  };
  let document = { snapshot, payloadHash: identity.documentPayloadHash };
  let rendered;
  let failure;
  const jobs = {
    claim: async () => identity,
    completeRender: async (_identity, bytes) => { rendered = bytes; },
    attemptFailed: async (...args) => { failure = args.slice(0,4); },
  };
  const db = { invoiceDocument: {findUnique:async () => document} };
  const processor = new InvoicePdfRenderProcessor(jobs, db, {workerId:'synthetic-worker',renderTimeoutMs:5000,assetsDir});
  await processor.process(identity.jobId, {finalAttempt:false});
  assert.equal(failure, undefined, 'production processor did not render with its sandbox');
  assert(rendered?.subarray(0,5).equals(Buffer.from('%PDF-')));
  assert(rendered.length > 10_000 && rendered.length <= 2_000_000);
  const startupAndRenderMs = Math.round(process.uptime() * 1000);

  document = null;
  const original = rendered;
  await processor.process(identity.jobId, {finalAttempt:false});
  assert.deepEqual(failure, [identity.jobId,2,false,'RENDER_FAILED']);
  assert.equal(rendered, original);
  fs.writeFileSync('/evidence/invoice.pdf', rendered);
  fs.writeFileSync('/evidence/runtime.json', JSON.stringify({startupAndRenderMs, pdfBytes:rendered.length, failure:failure[3]}));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
