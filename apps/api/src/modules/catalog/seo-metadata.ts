type ProductMetaInput = { name: string; descriptionText?: string | null; brandName?: string | null };
const storeName = 'ایرانی یراق';
const normalize = (value: string | null | undefined) => (value ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();

/** A conservative fallback for published product copy. Input must already be plain text. */
export function productMetaDescription({ name, descriptionText, brandName }: ProductMetaInput): string {
  const title = normalize(name)
    .replace(/^ایرانی یراق\s*[|،؛-]?\s*/u, '')
    .replace(/(?:\s*[|،؛-]\s*)?ایرانی یراق$/u, '')
    .trim();
  const ending = `مشخصات و قیمت در ${storeName}.`;
  const room = 160 - title.length - ending.length - 4;
  let detail = '';
  for (const clause of normalize(descriptionText).split(/(?<=[.!؟؛])\s+/u)) {
    if (clause.length >= 18 && clause.length <= room && !clause.includes(storeName)
      && !clause.toLowerCase().startsWith(title.toLowerCase())) {
      detail = clause;
      break;
    }
  }
  const brand = normalize(brandName);
  const includeBrand = brand && !title.includes(brand) && !detail.includes(brand)
    && title.length + brand.length + ending.length + (detail ? detail.length : 0) + 12 <= 160;
  return [title, ...(includeBrand ? [`برند ${brand}`] : []), ...(detail ? [detail.replace(/[.!؟؛]+$/u, '')] : []), ending].join('؛ ');
}
