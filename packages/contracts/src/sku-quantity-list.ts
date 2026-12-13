import { MAX_CART_LINE_QUANTITY } from './cart';

const digits = ['0123456789', '۰۱۲۳۴۵۶۷۸۹', '٠١٢٣٤٥٦٧٨٩'];

function digitValue(character: string): number {
  for (const alphabet of digits) {
    const value = alphabet.indexOf(character);
    if (value >= 0) return value;
  }
  return -1;
}

function parseLine(line: string) {
  let cursor = line.length;
  let digitsStart = cursor;
  while (digitsStart > 0 && digitValue(line.charAt(digitsStart - 1)) >= 0) digitsStart--;
  if (digitsStart === cursor) return null;
  cursor = digitsStart;
  while (cursor > 0 && ' \t,،'.includes(line.charAt(cursor - 1))) cursor--;
  if (cursor === digitsStart) return null;
  const sku = line.slice(0, cursor).trim();
  if (!sku || sku.length > 120) return null;

  let quantity = 0;
  for (let i = digitsStart; i < line.length; i++) {
    quantity = quantity * 10 + digitValue(line.charAt(i));
    if (quantity > MAX_CART_LINE_QUANTITY) return null;
  }
  return quantity > 0 ? { sku, quantity } : null;
}

/** Decode pasted SKU and quantity rows without normalizing the SKU itself. */
export function parseSkuQuantityList(text: string): { sku: string; quantity: number }[] | null {
  if (text.length > 16_000) return null;
  const result = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const parsed = parseLine(line);
    if (!parsed || result.length === 100) return null;
    result.push(parsed);
  }
  return result.length ? result : null;
}
