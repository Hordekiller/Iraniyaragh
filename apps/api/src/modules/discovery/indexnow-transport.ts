import { isCanonicalSlug, parsePublicWebOrigin } from './discovery.policy';

type Post = (endpoint: string, options: RequestInit) => Promise<{ status: number }>;
type Result = 'ACCEPTED' | 'DEAD' | 'RETRY' | 'UNKNOWN';

// No default HTTP client, credentials or startup hook. Ownership must be
// verified separately using the protocol's root key file convention.
export function indexNowTransport(origin: string, key: string, post: Post) {
  parsePublicWebOrigin(origin, 'production');
  if (!/^[a-zA-Z0-9-]{8,128}$/u.test(key)) throw new Error('Invalid IndexNow configuration.');
  const prefix = origin + '/blog/';
  return async (urls: readonly string[], signal: AbortSignal): Promise<Result> => {
    if (!urls.length || urls.length > 50) return 'DEAD';
    try {
      for (const url of urls) {
        const slug = decodeURIComponent(url.slice(prefix.length));
        if (!isCanonicalSlug(slug) || url !== prefix + encodeURIComponent(slug)) return 'DEAD';
      }
      const { status } = await post('https://api.indexnow.org/indexnow', {
        method: 'POST', credentials: 'omit', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host: new URL(origin).hostname, key, urlList: [...new Set(urls)] }),
      });
      if (status === 200 || status === 202) return 'ACCEPTED';
      if (status === 429) return 'RETRY';
      return [400, 403, 422].includes(status) ? 'DEAD' : 'UNKNOWN';
    } catch { return 'UNKNOWN'; }
  };
}

// A host scheduler may invoke this tick. Busy or disabled ticks never queue
// extra drains. Database leases coordinate distinct processes.
export function discoveryTick(drain: () => Promise<number>) {
  let running = false;
  return async (enabled: boolean) => {
    if (!enabled || running) return 0;
    running = true;
    try { return await drain(); }
    finally { running = false; }
  };
}
