/** A conservative fallback for published product copy. Input must already be plain text. */
export function productMetaDescription(input: { name: string; descriptionText?: string | null; brandName?: string | null }): string {
  const clean = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();
  const name = clean(input.name).replace(/^ایرانی یراق\s*[|،؛-]?\s*/u, '').replace(/(?:\s*[|،؛-]\s*)?ایرانی یراق$/u, '').trim();
  const brand = clean(input.brandName ?? '');
  const store = 'ایرانی یراق';
  const suffix = `مشخصات و قیمت در ${store}.`;
  const raw = clean(input.descriptionText ?? '');
  // A complete first sentence or clause is preferable to a cut word or claim.
  const sentences = raw.split(/(?<=[.!؟؛])\s+/u).map(part => part.trim()).filter(Boolean);
  const available = 160 - name.length - suffix.length - 4;
  const feature = sentences.find(part => part.length <= available && part.length >= 18
    && !part.includes(store) && !part.toLowerCase().startsWith(name.toLowerCase())) ?? '';
  const parts = [name];
  if (brand && !name.includes(brand) && !feature.includes(brand) && name.length + brand.length + suffix.length + (feature ? feature.length : 0) + 12 <= 160) parts.push(`برند ${brand}`);
  if (feature) parts.push(feature.replace(/[.!؟؛]+$/u, ''));
  return `${parts.join('؛ ')}؛ ${suffix}`;
}
