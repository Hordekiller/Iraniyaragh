import type { CatalogService } from '../catalog/catalog.service';

// Internal, provider-neutral boundary. Neither an external model nor an HTTP
// endpoint is registered by this module. Keep image uploads off until a
// purpose-specific validation, authorization, retention and provider ADR exists.
export type ShoppingDiscoveryResult =
  | { kind: 'unavailable'; reason: 'DISABLED' | 'IMAGE_NOT_CONFIGURED' | 'INVALID_INPUT' | 'SEARCH_UNAVAILABLE' }
  | { kind: 'catalog'; candidates: ShoppingCitation[]; degraded: boolean };

export type ShoppingCitation = { productId: string; slug: string; name: string };

export interface ShoppingDiscoveryPort {
  discover(input: unknown): Promise<ShoppingDiscoveryResult>;
}

type CatalogRetrieval = Pick<CatalogService, 'searchPublicProducts'>;

// Only an internal caller can supply this policy. No customer request may set
// it: a future entry point must apply authorization, consent and rate limits
// before calling the port. With no approved policy, retrieval is disabled.
export function createShoppingDiscovery(
  catalog: CatalogRetrieval,
  policy?: { allowDeterministicTextRetrieval: boolean },
): ShoppingDiscoveryPort {
  return {
    async discover(input) {
      if (policy?.allowDeterministicTextRetrieval !== true) {
        return { kind: 'unavailable', reason: 'DISABLED' };
      }
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        return { kind: 'unavailable', reason: 'INVALID_INPUT' };
      }
      const request = input as Record<string, unknown>;
      const keys = Object.keys(request);
      // Reject unsupported request fields, including image bytes, file
      // references and account identifiers, even for image intent.
      if (request.kind === 'image' && keys.length === 1 && keys[0] === 'kind') {
        return { kind: 'unavailable', reason: 'IMAGE_NOT_CONFIGURED' };
      }
      if (keys.length !== 2 || !keys.includes('kind') || !keys.includes('query') || request.kind !== 'text'
        || typeof request.query !== 'string') {
        return { kind: 'unavailable', reason: 'INVALID_INPUT' };
      }
      // Bound the raw input before trimming. Common contact details and
      // URL/data references are not catalog terms; do not pass them to SQL.
      // This is only a conservative screen, not an anonymization guarantee.
      const rawQuery = request.query;
      if (rawQuery.length > 150 || /\p{Cc}/u.test(rawQuery)) {
        return { kind: 'unavailable', reason: 'INVALID_INPUT' };
      }
      // Persian copy/paste may insert ZWNJ or direction marks in contact
      // details. Normalize only the screen; retain legitimate search text
      // (including Persian joiners) for the catalog's own normalization.
      const screeningQuery = rawQuery.normalize('NFKC').replace(/\p{Cf}/gu, '');
      if (screeningQuery.includes('@') || /:\/\/|\b(?:https?|ftp|file|data|mailto):|\bwww\./iu.test(screeningQuery)
        || /\.\p{L}{2,}/u.test(screeningQuery)
        || /\p{Nd}{10,}/u.test(screeningQuery.replace(/[\p{Zs}\p{Pd}()+.−]/gu, ''))) {
        return { kind: 'unavailable', reason: 'INVALID_INPUT' };
      }
      const query = rawQuery.trim();
      if (query.length < 2 || query.split(/\s+/u).length > 8
        || query.replace(/[^\p{L}\p{N}]/gu, '').length < 2) {
        return { kind: 'unavailable', reason: 'INVALID_INPUT' };
      }
      try {
        const result = await catalog.searchPublicProducts({ search: query, page: 1, perPage: 8, sortBy: 'relevance' });
        const candidates: ShoppingCitation[] = [];
        const seen = new Set<string>();
        for (const item of result.data.items.slice(0, 8)) {
          if (item.status !== 'PUBLISHED' || seen.has(item.id)) continue;
          seen.add(item.id);
          candidates.push({ productId: item.id, slug: item.slug, name: item.name });
        }
        // Only the existing public catalog projection supplies citations.
        // No model-generated answers, prices, stock, recommendation scores,
        // or compatibility claims are emitted.
        return { kind: 'catalog', candidates, degraded: result.data.degraded };
      } catch {
        // Do not expose or log the raw query or backend error.
        return { kind: 'unavailable', reason: 'SEARCH_UNAVAILABLE' };
      }
    },
  };
}
