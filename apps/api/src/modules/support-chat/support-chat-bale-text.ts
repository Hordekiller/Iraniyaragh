export const BALE_NOTICE = 'پیام جدید پشتیبانی در وب‌سایت ایرانی یراق.';
const referencePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const referenceLabel = '\nشناسهٔ گفتگو در صف پشتیبانی سایت: ';

export function isSupportReference(value: string) {
  return referencePattern.test(value);
}

export function genericSupportNotice(reference: string | null) {
  return reference && isSupportReference(reference) ? BALE_NOTICE + referenceLabel + reference : BALE_NOTICE;
}

export const BALE_TEXT_CONSENT = 'bale-message-v2-two-operators';
/** Independently block all customer text at the final network boundary. */
export function validBaleNotice(text: string): boolean {
  const prefix = BALE_NOTICE + referenceLabel;
  return text === BALE_NOTICE || (text.startsWith(prefix) && isSupportReference(text.slice(prefix.length)));
}
