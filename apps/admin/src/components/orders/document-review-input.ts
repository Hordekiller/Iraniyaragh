import type { DocumentReviewDecision, DocumentReviewDetail, DocumentReviewInput } from '@/lib/shipments/shipping-document-review-api';
export const emptyDocumentReview = () => ({
  decision: '' as DocumentReviewDecision | '', receipt: '', reference: '', reason: '', documentsInspected: false, nonOverlappingCostsConfirmed: false, documentedZeroConfirmed: false,
});
export type DocumentReviewDraft = ReturnType<typeof emptyDocumentReview>;
const fail = (): never => { throw new Error('تصمیم، مستندات و تأییدهای لازم را به‌صورت دقیق وارد کنید.'); };
const referencePattern = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const receiptPattern = /^[A-Z0-9][A-Z0-9._:-]*$/;
export function requiresDocumentedZero(detail: DocumentReviewDetail): boolean {
  return detail.evidence.carrierCostRial === '0' || detail.evidence.packagingCostRial === '0';
}
export function completeDocumentedCosts(detail: DocumentReviewDetail): boolean {
  const e = detail.evidence;
  return e.completeCostsRecorded && !!e.carrier && e.carrierCostRial !== null && e.packagingCostRial !== null && !!e.carrierCostReference && !!e.packagingCostReference;
}
export function buildDocumentReview(detail: DocumentReviewDetail, actorId: string, draft: DocumentReviewDraft): DocumentReviewInput {
  if (!actorId || !detail.evidence.isCurrent || detail.evidence.measurementActorId === actorId ||
    detail.providerVerified !== false || detail.financialAdjustmentAuthorized !== false) return fail();
  if (!draft.reason || draft.reason.length > 500 || draft.reason.trim() !== draft.reason || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(draft.reason)) return fail();
  const reviewReference = draft.reference === '' ? null : draft.reference;
  if (reviewReference !== null && (reviewReference.length > 160 || !referencePattern.test(reviewReference))) return fail();
  const expectedReviewRevision = detail.review?.revision ?? null;
  if (draft.decision === 'REJECTED') return { expectedReviewRevision, decision: draft.decision, reviewReference,
    carrierReceiptIdentifier: null, documentsInspected: false, nonOverlappingCostsConfirmed: false, documentedZeroConfirmed: false, reason: draft.reason };
  if (draft.decision !== 'STAFF_DOCUMENTS_ATTESTED' || !completeDocumentedCosts(detail) || !reviewReference ||
    !receiptPattern.test(draft.receipt) || draft.receipt.length > 128 || !draft.documentsInspected || !draft.nonOverlappingCostsConfirmed ||
    draft.documentedZeroConfirmed !== requiresDocumentedZero(detail)) return fail();
  return { expectedReviewRevision, decision: draft.decision, reviewReference, carrierReceiptIdentifier: draft.receipt,
    documentsInspected: true, nonOverlappingCostsConfirmed: true, documentedZeroConfirmed: draft.documentedZeroConfirmed, reason: draft.reason };
}
