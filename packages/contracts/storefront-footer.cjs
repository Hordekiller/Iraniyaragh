'use strict';
const GROUPS = Object.freeze([['shopping', 'خرید و خدمات'], ['support', 'پیگیری سفارش و راهنما'], ['storeInfo', 'دربارهٔ فروشگاه و قوانین']]);
const ROUTES = Object.freeze([
  ['categories', 'دسته‌بندی کالاها', 'shopping'], ['search', 'جستجوی کالا', 'shopping'],
  ['cart', 'سبد خرید', 'shopping'], ['customDoors', 'ساخت درب سفارشی', 'shopping'], ['trade', 'خرید همکاری', 'shopping'],
  ['account', 'حساب کاربری', 'support'], ['orders', 'پیگیری سفارش‌ها', 'support'], ['shipping', 'ارسال و تحویل', 'support'],
  ['returns', 'شرایط مرجوعی و گارانتی', 'support'], ['contact', 'تماس و پشتیبانی', 'support'], ['help', 'راهنمای مشتری', 'support'],
  ['about', 'دربارهٔ ایرانی یراق', 'storeInfo'], ['blog', 'مقالات و راهنماها', 'storeInfo'],
  ['privacy', 'حریم خصوصی', 'storeInfo'], ['terms', 'قوانین و شرایط فروش', 'storeInfo'],
]);
const FOOTER_ROUTES = Object.freeze(ROUTES.map(([route]) => route));
const FOOTER_GROUPS = Object.freeze(GROUPS.map(([id]) => id));
const APP_PROVIDERS = Object.freeze([['myket', 'دریافت برنامه از مایکت'], ['googlePlay', 'دریافت برنامه از گوگل پلی'], ['cafeBazaar', 'دریافت برنامه از کافه بازار']]);
const FOOTER_APP_PROVIDERS = Object.freeze(APP_PROVIDERS.map(([provider]) => provider));
const LEGACY_ROUTES = ['about','contact','categories','search','cart','account','blog','help','privacy','terms'];
function defaultStorefrontFooter() {
  return {
    groups: GROUPS.map(([id, label]) => ({ id, label })),
    quickLinks: ROUTES.map(([route, label, group]) => ({ route, label, group, enabled: true })),
    directions: { label: 'مسیریابی فروشگاه', url: '', enabled: false },
    androidApps: APP_PROVIDERS.map(([provider, label]) => ({ provider, label, url: '', enabled: false })),
    iosInstall: { label: 'افزودن به صفحهٔ اصلی آیفون و آیپد', enabled: false },
  };
}
function normalizeLabel(value) {
  return typeof value === 'string' && value.trim().length >= 2 && value.trim().length <= 60
    && !/[<>\p{Cc}\p{Bidi_Control}]/u.test(value) ? value.trim() : null;
}
function normalizeFooterUrl(value, kind) {
  if (value === '') return '';
  if (typeof value !== 'string' || value.length > 700 || /[\s\\\p{Cc}]/u.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (kind === 'myket') {
    return url.hostname === 'myket.ir' && url.pathname === '/app/com.iraniyaragh.app' && !url.search && !url.hash ? url.href : null;
  }
  if (kind === 'googlePlay') {
    return url.hostname === 'play.google.com' && url.pathname === '/store/apps/details'
      && url.searchParams.size === 1 && url.searchParams.get('id') === 'com.iraniyaragh.app' && !url.hash ? url.href : null;
  }
  if (kind === 'cafeBazaar') {
    return url.hostname === 'cafebazaar.ir' && url.pathname === '/app/com.iraniyaragh.app' && !url.search && !url.hash ? url.href : null;
  }
  if (kind !== 'directions') return null;

  const googleMaps = ['www.google.com', 'maps.google.com'].includes(url.hostname)
    && (url.pathname === '/maps' || url.pathname.startsWith('/maps/'));
  const shortGoogle = url.hostname === 'maps.app.goo.gl' && /^\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname) && !url.search && !url.hash;
  const neshan = (url.hostname === 'neshan.org' && (url.pathname === '/maps' || url.pathname.startsWith('/maps/')))
    || url.hostname === 'map.neshan.org';
  const balad = url.hostname === 'balad.ir' && url.pathname.length > 1;
  // Link only, never fetched or embedded by the store. Exact provider hosts are required.
  return googleMaps || shortGoogle || neshan || balad ? url.href : null;
}
function external(input, kind) {
  if (!input || typeof input !== 'object' || typeof input.enabled !== 'boolean' || Object.keys(input).some(key => !['label','url','enabled'].includes(key))) return null;
  const label = normalizeLabel(input.label);
  const url = normalizeFooterUrl(input.url, kind);
  return label && url !== null && (!input.enabled || url !== '') ? { label, enabled: input.enabled, url } : null;
}
function normalizeAndroidApps(raw, defaults) {
  if (raw.androidApps === undefined) {
    // A published/older snapshot has one Myket entry. Preserve that explicit consent,
    // caption and link; the two new providers are not enabled or filled in.
    const previous = external(raw.androidApp, 'myket');
    if (!previous) return null;
    return defaults.androidApps.map(item => item.provider === 'myket' ? { ...item, ...previous } : item);
  }
  if (raw.androidApp !== undefined || !Array.isArray(raw.androidApps) || raw.androidApps.length !== FOOTER_APP_PROVIDERS.length) return null;
  const seen = new Set();
  const apps = [];
  for (const item of raw.androidApps) {
    if (!item || !FOOTER_APP_PROVIDERS.includes(item.provider) || seen.has(item.provider) || Object.keys(item).some(key => !['provider','label','url','enabled'].includes(key))) return null;
    const { provider, ...link } = item;
    const normalized = external(link, provider);
    if (!normalized) return null;
    seen.add(provider);
    apps.push({ provider, ...normalized });
  }
  return apps;
}
function normalizeIosInstall(raw, fallback) {
  if (raw === undefined) return fallback; // Older settings never implicitly enable guidance.
  if (!raw || typeof raw !== 'object' || typeof raw.enabled !== 'boolean' || Object.keys(raw).some(key => !['label','enabled'].includes(key))) return null;
  const label = normalizeLabel(raw.label);
  return label ? { label, enabled: raw.enabled } : null;
}
function normalizeStorefrontFooter(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.quickLinks)) return null;
  // Backward-compatible reader: a previous ten-route editor has explicit user choices.
  // Keep labels, visibility and relative order; newly introduced links remain disabled.
  const legacy = raw.groups === undefined && raw.quickLinks.length === LEGACY_ROUTES.length;
  const defaults = defaultStorefrontFooter();
  const routes = legacy ? LEGACY_ROUTES : FOOTER_ROUTES;
  if (raw.quickLinks.length !== routes.length) return null;
  let groups = defaults.groups;
  if (!legacy) {
    if (!Array.isArray(raw.groups) || raw.groups.length !== FOOTER_GROUPS.length) return null;
    const seenGroups = new Set();
    groups = [];
    for (const item of raw.groups) {
      if (!item || !FOOTER_GROUPS.includes(item.id) || seenGroups.has(item.id) || Object.keys(item).some(key => !['id','label'].includes(key))) return null;
      const label = normalizeLabel(item.label);
      if (!label) return null;
      seenGroups.add(item.id);
      groups.push({ id: item.id, label });
    }
  }
  const seen = new Set();
  const quickLinks = [];
  for (const item of raw.quickLinks) {
    if (!item || !routes.includes(item.route) || seen.has(item.route) || typeof item.enabled !== 'boolean' || Object.keys(item).some(key => !['route','label','enabled','group'].includes(key))) return null;
    const label = normalizeLabel(item.label);
    const group = legacy ? defaults.quickLinks.find(link => link.route === item.route).group : item.group;
    if (!label || !FOOTER_GROUPS.includes(group)) return null;
    seen.add(item.route);
    quickLinks.push({ route: item.route, label, group, enabled: item.enabled });
  }
  if (legacy) for (const link of defaults.quickLinks) {
    if (!seen.has(link.route)) quickLinks.push({ ...link, enabled: false });
  }
  const directions = external(raw.directions, 'directions');
  const androidApps = normalizeAndroidApps(raw, defaults);
  const iosInstall = normalizeIosInstall(raw.iosInstall, defaults.iosInstall);
  return directions && androidApps && iosInstall ? { groups, quickLinks, directions, androidApps, iosInstall } : null;
}
function defaultStorefrontIdentity() {
  return { footerTagline: 'فروشگاه تخصصی ابزار و یراق‌آلات', organizationDescription: 'فروشگاه تخصصی یراق‌آلات کابینت و ابزار' };
}
function identityText(value, maxLength) {
  if (typeof value !== 'string' || /[<>\p{Cc}\p{Cf}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(value.replace(/\u200c/gu, ''))) return null;
  const text = value.trim();
  return text.length >= 2 && text.length <= maxLength && text.replace(/\u200c/gu, '').trim().length >= 2 ? text : null;
}
function normalizeStorefrontIdentity(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 2 || !Object.prototype.hasOwnProperty.call(raw, 'footerTagline') || !Object.prototype.hasOwnProperty.call(raw, 'organizationDescription')) return null;
  const footerTagline = identityText(raw.footerTagline, 100);
  const organizationDescription = identityText(raw.organizationDescription, 240);
  return footerTagline && organizationDescription ? { footerTagline, organizationDescription } : null;
}
module.exports = { defaultStorefrontIdentity, normalizeStorefrontIdentity, FOOTER_APP_PROVIDERS, FOOTER_GROUPS, FOOTER_ROUTES, defaultStorefrontFooter, normalizeStorefrontFooter, normalizeFooterUrl };
