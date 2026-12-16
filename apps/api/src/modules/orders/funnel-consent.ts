import { createHash, randomBytes } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { readCookie } from '../auth/auth-http';

export const FUNNEL_POLICY = 'accepted-funnel-v2';
export const FUNNEL_COOKIE = '__Host-iy_ga4_consent';
export const FUNNEL_TTL = 30 * 60 * 1000;
export const FUNNEL_COOKIE_OPTIONS = { secure: true, httpOnly: true, sameSite: 'strict', path: '/' } as const;
const opaque = /^[A-Za-z0-9_-]{43}$/;

export function funnelOrigin(env: NodeJS.ProcessEnv): string | null {
  if (env.GA4_FUNNEL_ENABLED !== 'true' || env.GA4_FUNNEL_PRIVACY_APPROVED !== 'true') return null;
  try {
    const url = new URL(env.GA4_FUNNEL_ORIGIN ?? '');
    return url.protocol === 'https:' && url.origin === env.GA4_FUNNEL_ORIGIN ? url.origin : null;
  } catch { return null; }
}
export function requireFunnelOrigin(request: Request, expected: string) {
  const site = request.headers['sec-fetch-site'];
  if (request.headers.origin !== expected || (site !== undefined && site !== 'same-origin'))
    throw new ForbiddenException();
}
export const newFunnelToken = () => randomBytes(32).toString('base64url');
export const digestFunnelToken = (token: string) => createHash('sha256').update(token).digest('hex');
export function funnelCookieDigest(request: Request) {
  const token = readCookie(request, FUNNEL_COOKIE);
  return token && opaque.test(token) ? digestFunnelToken(token) : undefined;
}
