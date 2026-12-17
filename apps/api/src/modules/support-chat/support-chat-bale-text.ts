import { baleOwnerTestRequested } from './support-chat-bale-owner-test';

export const BALE_NOTICE = '#پشتیبانی\nپیام جدید پشتیبانی در وب‌سایت ایرانی یراق.';
const referencePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const referenceLabel = '\nشناسهٔ گفتگو در صف پشتیبانی سایت: ';

export function isSupportReference(value: string) {
  return referencePattern.test(value);
}

export function genericSupportNotice(reference: string | null) {
  return reference && isSupportReference(reference) ? BALE_NOTICE + referenceLabel + reference : BALE_NOTICE;
}

export const BALE_TEXT_ROUTING_VERSION = 'bale-support-routing-v1';
/** Revalidate the constructed payload independently at the final network boundary. */
export function validBaleNotice(text: string, allowBody = false): boolean {
  const prefix = BALE_NOTICE + referenceLabel;
  if (text === BALE_NOTICE || (text.startsWith(prefix) && isSupportReference(text.slice(prefix.length)))) return true;
  if (!allowBody || text.length > 3900) return false;
  if (text.startsWith(BALE_NOTICE + nameLabel)) {
    const [head, reference, extraRef] = text.slice((BALE_NOTICE + nameLabel).length).split(referenceLabel);
    if (!reference || extraRef !== undefined || !isSupportReference(reference)) return false;
    const [contact, body, extraBody] = head.split(bodyLabel);
    const [name, mobile, extraContact] = contact.split(phoneLabel);
    return extraBody === undefined && extraContact === undefined && !!body && safeBaleBody(body) === body &&
      !!name && safeBaleName(name) === name && verifiedMobile(mobile);
  }
  if (!text.startsWith(prefix)) return false;
  const [reference, body, extra] = text.slice(prefix.length).split(bodyLabel);
  return !extra && !!body && isSupportReference(reference) && safeBaleBody(body) === body;
}

export function baleTextCutover(env = process.env): Date | null {
  const value = env.SUPPORT_CHAT_BALE_TEXT_NOT_BEFORE;
  if (baleOwnerTestRequested(env) || env.SUPPORT_CHAT_BALE_TEXT_FORWARDING !== 'true' || env.SUPPORT_CHAT_BALE_TEXT_DISCLOSURE_APPROVED !== 'true' ||
      env.SUPPORT_CHAT_CONTACT_REQUIRED !== 'true' ||
      env.SUPPORT_CHAT_ENABLED !== 'true' ||
      env.SUPPORT_CHAT_BALE_OUTBOX_ENABLED !== 'true' ||
      !value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString() === value ? time : null;
}

const nameLabel = '\nنام و نام خانوادگی: ';
const phoneLabel = '\nشمارهٔ تماس: ';
const verifiedMobile = (value: string | null | undefined): value is string =>
  typeof value === 'string' && /^\+?[0-9]{10,13}$/.test(value) && value.length <= 13;
function safeBaleName(value: string) {
  const name = value.normalize('NFKC').trim().replace(/ +/g, ' ');
  return name.length >= 2 && name.length <= 100 && /^[\p{L}\p{M}][\p{L}\p{M} \u200c]*$/u.test(name) ? name : null;
}
const bodyLabel = '\n\nمتن پیام مشتری:\n';
const digits = '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩';
const visual: Record<string, string> = {
  '#': '＃', '@': '＠', '*': '＊', '_': '＿', '~': '～', '`': '｀', '[': '［', ']': '］',
  '(': '（', ')': '）', '<': '＜', '>': '＞', '\\': '＼', '|': '｜', '!': '！', '=': '＝',
  '.': '．', ':': '：', '/': '／', '-': '－', '+': '＋', '&': '＆',
};

/** Best-effort data minimization, not a guarantee of personal-data recognition. */
export function safeBaleBody(content: string): string | null {
  if (!content || content.length > 2000) return null;
  const normalized = content.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu,
    char => char === '\u200c' ? char : /[\n\r\t]/.test(char) ? ' ' : '')
    .replace(/\s+/gu, ' ').trim();
  const scan = normalized.replace(/[۰-۹٠-٩]/g, char => String(digits.indexOf(char) % 10)).replace(/\u200c/g, '');
  if (!normalized || /\d(?:[\s\p{P}\p{S}]*\d){3}/u.test(scan) ||
      /https?:|www\.|[\w.+-]+@[\w.-]+\.|\b(?:otp|pin|cvv2?|password|token|secret|bearer)\b|رمز|کد\s*(?:پیامکی|ت[اأ]یید|ورود|یک.?بار)|شماره\s*کارت/u.test(scan.toLowerCase())) return null;
  return normalized.replace(/[#@*_~`[\]()<>\\|!=.:/\-+&]/g, char => visual[char]);
}

export function productionSupportNotice(reference: string | null, content: string | null,
  contact?: { name: string | null; mobile: string | null },
): string {
  const generic = genericSupportNotice(reference);
  const body = content && safeBaleBody(content);
  if (!reference || !isSupportReference(reference) || !body) return generic;
  const name = contact?.name && safeBaleName(contact.name);
  if (name && verifiedMobile(contact?.mobile)) {
    return BALE_NOTICE + nameLabel + name + phoneLabel + contact.mobile + bodyLabel + body + referenceLabel + reference;
  }
  return generic + bodyLabel + body;
}
