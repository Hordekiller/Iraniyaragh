import { expect, it, vi } from 'vitest';
import { discoveryTick, indexNowTransport } from './indexnow-transport';

const origin = 'https://example.com';
const url = origin + '/blog/' + encodeURIComponent('لولا');
const signal = new AbortController().signal;
const sample = 'synthetic-only';

it.each([[200, 'ACCEPTED'], [202, 'ACCEPTED'], [429, 'RETRY'], [400, 'DEAD'], [403, 'DEAD'], [422, 'DEAD'], [503, 'UNKNOWN']] as const)(
  'maps HTTP %i without treating transport acceptance as indexing', async (status, expected) => {
    const post = vi.fn().mockResolvedValue({ status });
    expect(await indexNowTransport(origin, sample, post)([url, url], signal)).toBe(expected);
    expect(post).toHaveBeenCalledWith('https://api.indexnow.org/indexnow', expect.objectContaining({
      method: 'POST', redirect: 'error', credentials: 'omit', signal,
      body: JSON.stringify({ host: 'example.com', key: sample, urlList: [url] }),
    }));
  });

it('refuses arbitrary hosts, private paths, pagination and excessive batches before dispatch', async () => {
  const post = vi.fn().mockRejectedValue(new Error('lost reply'));
  expect(() => indexNowTransport(origin, '', post)).toThrow();
  const send = indexNowTransport(origin, sample, post);
  for (const urls of [[], [url + '?q=1'], [origin + '/admin/secret'], [url.replace('example', 'another')], Array(51).fill(url)]) {
    expect(await send(urls, signal)).toBe('DEAD');
  }
  expect(post).not.toHaveBeenCalled();
  expect(await send([url], signal)).toBe('UNKNOWN');
});

it('skips disabled and concurrent ticks, recovering after failure', async () => {
  const drain = vi.fn().mockRejectedValueOnce(new Error('failure')).mockResolvedValue(3);
  const tick = discoveryTick(drain);
  expect(await tick(false)).toBe(0);
  await expect(tick(true)).rejects.toThrow();
  expect(await Promise.all([tick(true), tick(true)])).toEqual([3, 0]);
  expect(drain).toHaveBeenCalledTimes(2);
});
