'use strict';

const storeName = 'ایرانی یراق';
const normalize = value => (value ?? '').normalize('NFC').replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/[\t\r\n ]+/gu, ' ').trim();
const comparable = value => normalize(value).toLocaleLowerCase('fa-IR').replace(/[\u200c\s]+/gu, '');
const verifiedBrandAliases = { asia: ['آسیا'] };

/** Deterministic fallback only; editorial metadata always takes precedence. */
function productMetaDescription(input) {
  const name = normalize(input.name).replace(/^ایرانی یراق\s*[|،؛-]?\s*/u, '').replace(/(?:\s*[|،؛-]\s*)?ایرانی یراق$/u, '').trim();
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
  return [name, ...(includeBrand ? [`برند ${brand}`] : []), ...(detail ? [detail.replace(/[.!؟؛]+$/u, '')] : []), ending].join('؛ ');
}

module.exports = { productMetaDescription };
