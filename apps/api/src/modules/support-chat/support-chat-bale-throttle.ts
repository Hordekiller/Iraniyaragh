export class BaleThrottled extends Error {
  constructor(readonly retryAfterMs: number | null) {
    super('Bale temporarily limited requests.');
  }
}

export function parseBaleRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  const hint = value?.trim() ?? '';
  if (/^[0-9]{1,16}$/.test(hint)) {
    const delay = Number(hint) * 1000;
    return Number.isSafeInteger(delay) ? delay : null;
  }
  if (!/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$/.test(hint)) return null;
  const time = Date.parse(hint);
  return Number.isFinite(time) && new Date(time).toUTCString() === hint ? Math.max(0, time - now) : null;
}
