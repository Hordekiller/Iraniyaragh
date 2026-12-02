'use strict';

const storeName = 'ایرانی یراق';
const normalize = value => (value ?? '').normalize('NFC').replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/[\t\r\n ]+/gu, ' ').trim();
const comparable = value => normalize(value).toLocaleLowerCase('fa-IR').replace(/[\u200c\s]+/gu, '');
const verifiedBrandAliases = { asia: ['آسیا'] };
const titleSeparators = new Set(['|', '،', '؛', '-']);
const sentenceEnd = new Set(['.', '!', '؟', '؛']);

function withoutStoreIdentity(value) {
  let title = normalize(value);
  if (title.startsWith(storeName)) {
    title = title.slice(storeName.length).trimStart();
    if (titleSeparators.has(title[0])) title = title.slice(1).trimStart();
  }
  if (title.endsWith(storeName)) {
    title = title.slice(0, -storeName.length).trimEnd();
    if (titleSeparators.has(title.at(-1))) title = title.slice(0, -1).trimEnd();
  }
  return title;
}

function withoutFinalPunctuation(value) {
  let end = value.length;
  while (end > 0 && sentenceEnd.has(value[end - 1])) end--;
  return value.slice(0, end);
}

/** Deterministic fallback only; editorial metadata always takes precedence. */
function productMetaDescription(input) {
  const name = withoutStoreIdentity(input.name);
  const brand = normalize(input.brandName);
  const ending = `مشخصات و قیمت در ${storeName}.`;
  const room = 160 - name.length - ending.length - 4;
  const detail = normalize(input.descriptionText).split(/(?<=[.!؟؛])\s+/u)
    .map(sentence => sentence.trim()).find(sentence => sentence.length >= 18 && sentence.length <= room
      && /[.!؟]$/u.test(sentence) && !comparable(sentence).includes(comparable(storeName))
      && !comparable(sentence).startsWith(comparable(name))) ?? '';
  const brandInName = comparable(name).includes(comparable(brand))
    || (verifiedBrandAliases[brand.toLocaleLowerCase('en-US')] ?? []).some(alias => comparable(name).includes(comparable(alias)));
  const includeBrand = brand && !brandInName
    && !comparable(detail).includes(comparable(brand))
    && name.length + brand.length + ending.length + (detail ? detail.length : 0) + 12 <= 160;
  return [name, ...(includeBrand ? [`برند ${brand}`] : []), ...(detail ? [withoutFinalPunctuation(detail)] : []), ending].join('؛ ');
}

module.exports = { productMetaDescription };
