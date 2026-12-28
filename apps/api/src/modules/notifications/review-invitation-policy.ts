import type { ReviewInvitationReadiness } from '@iranyaragh/contracts';
import { NEWSLETTER_SMS_MAX_BODY_LENGTH, newsletterSmsPolicy } from './newsletter-policy';

/** Approval covers the exact invitation wording, link and opt-out scope. */
export const REVIEW_INVITATION_CONSENT_VERSION = '20261227-v1';
export const REVIEW_INVITATION_SOURCE_PREFIX = 'review-invitation:';
export const REVIEW_INVITATION_LIFETIME_MS = 24 * 60 * 60_000;

export function reviewInvitationReadiness(env: NodeJS.ProcessEnv = process.env, now = new Date()): ReviewInvitationReadiness {
  if (env.NEWSLETTER_REVIEW_INVITATIONS_ENABLED !== 'true') return { ready: false, blockingReason: 'DISABLED' };
  if (!newsletterSmsPolicy(env)) return { ready: false, blockingReason: 'SMS_NOT_READY' };
  if (env.NEWSLETTER_REVIEW_INVITATIONS_APPROVED_POLICY_VERSION !== REVIEW_INVITATION_CONSENT_VERSION)
    return { ready: false, blockingReason: 'POLICY_NOT_APPROVED' };
  const cutoff = reviewInvitationCutoff(env);
  if (!cutoff || cutoff > now) return { ready: false, blockingReason: 'INVALID_CUTOFF' };
  return { ready: true, blockingReason: null };
}

export function reviewInvitationCutoff(env: NodeJS.ProcessEnv = process.env): Date | null {
  const raw = env.NEWSLETTER_REVIEW_INVITATIONS_NOT_BEFORE;
  if (!raw || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(raw)) return null;
  const cutoff = new Date(raw);
  return Number.isFinite(cutoff.getTime()) && cutoff.toISOString() === raw ? cutoff : null;
}

/** Public canonical URL only. Never put order, account, login or capability
 * tokens in the link. Unrepresentable/oversized URLs are not solicited. */
export function reviewInvitationText(slug: string): string | null {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)) return null;
  const body = `ثبت نظر:\nhttps://iraniyaragh.com/products/${slug}#reviews`;
  return body.length <= NEWSLETTER_SMS_MAX_BODY_LENGTH ? body : null;
}

export function reviewInvitationSourceKey(productId: string): string | null {
  return /^[A-Za-z0-9_-]{1,120}$/u.test(productId) ? REVIEW_INVITATION_SOURCE_PREFIX + productId : null;
}
