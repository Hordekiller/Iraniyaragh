import { createPublicKey, verify, type KeyObject } from 'node:crypto';

export const TOROB_PUBLIC_KEY = createPublicKey({
  key: Buffer.from('MCowBQYDK2VwAyEAt6Mu4T0pBORY11W+QeM35UsmLO3vsf+6yKpFDEImFk0=', 'base64'),
  format: 'der',
  type: 'spki',
});
export const TOROB_PAGE_SIZE = 100;
export const TOROB_ID = /^[A-Za-z0-9_-]{1,200}$/u;
type TorobSort = 'date_added_desc' | 'date_updated_desc';
export type TorobProductRequest =
  | { kind: 'page'; page: number; sort: TorobSort }
  | { kind: 'cursor'; cursor: string | null }
  | { kind: 'unique'; identifiers: string[] }
  | { kind: 'url'; urls: string[] };

const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const segment = /^[A-Za-z0-9_-]+$/u;

export function verifyTorobProductToken(token: unknown, version: unknown, audience: string,
  publicKey: KeyObject = TOROB_PUBLIC_KEY, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (typeof token !== 'string' || token.length > 4096 || version !== '1' || !audience ||
      publicKey.asymmetricKeyType !== 'ed25519') return false;
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts.every(part => segment.test(part) &&
        Buffer.from(part, 'base64url').toString('base64url') === part)) return false;
    const [header, payload, signature] = parts as [string, string, string];
    const fields: unknown = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    if (!object(fields) || fields.alg !== 'EdDSA' || fields.typ !== 'JWT' || (fields.v !== 1 && fields.v !== '1') ||
        'crit' in fields || 'b64' in fields) return false;
    const sig = Buffer.from(signature, 'base64url');
    if (sig.length !== 64 || !verify(null, Buffer.from(header + '.' + payload), publicKey, sig)) return false;
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return object(claims) && claims.aud === audience && typeof claims.exp === 'number' &&
      typeof claims.nbf === 'number' && Number.isSafeInteger(claims.exp) && Number.isSafeInteger(claims.nbf) &&
      claims.nbf <= nowSeconds && nowSeconds < claims.exp;
  } catch {
    return false;
  }
}

function boundedStrings(value: unknown, validate: (entry: string) => boolean): string[] | null {
  if (!Array.isArray(value) || !value.length || value.length > TOROB_PAGE_SIZE ||
      !value.every(entry => typeof entry === 'string' && validate(entry))) return null;
  return [...new Set(value as string[])];
}

export function parseTorobProductRequest(input: unknown, origin: string): TorobProductRequest | null {
  if (!object(input)) return null;
  const keyCount = Object.keys(input).length;
  const hasExactly = (...keys: string[]) => keyCount === keys.length && keys.every(key => Object.hasOwn(input, key));
  if (hasExactly('page_uniques')) {
    const identifiers = boundedStrings(input.page_uniques, value => TOROB_ID.test(value));
    return identifiers ? { kind: 'unique', identifiers } : null;
  }
  if (hasExactly('page_urls')) {
    const urls = boundedStrings(input.page_urls, value => {
      if (value.length > 1500) return false;
      try {
        const url = new URL(value);
        return url.origin === origin && !url.username && !url.password && !url.hash;
      } catch {
        return false;
      }
    });
    return urls ? { kind: 'url', urls } : null;
  }
  if (hasExactly('page', 'sort') && typeof input.page === 'number' && Number.isSafeInteger(input.page) &&
      input.page >= 1 && input.page <= 10_000 &&
      (input.sort === 'date_added_desc' || input.sort === 'date_updated_desc')) {
    return { kind: 'page', page: input.page, sort: input.sort };
  }
  if (input.sort === 'product_id_desc' && (hasExactly('sort') || (hasExactly('cursor', 'sort') &&
      typeof input.cursor === 'string' && TOROB_ID.test(input.cursor)))) {
    return { kind: 'cursor', cursor: typeof input.cursor === 'string' ? input.cursor : null };
  }
  return null;
}
