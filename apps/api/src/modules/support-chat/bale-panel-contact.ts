import { Prisma } from '@prisma/client';

export type BalePanelContactScope = Readonly<{ notBefore: Date; panelRevision: string }>;

// Same SQL aliases as the canonical contact predicate: c=SupportConversation,
// u=User. This DB-only marker groups one current registration within a
// commissioned panel scope. It must not be sent to a client or written to
// provider notices, and must never be treated as an authorization credential.
export function balePanelContactGeneration(scope: BalePanelContactScope) {
  return Prisma.sql`encode(sha256(convert_to(jsonb_build_array(
    'bale-panel-contact-v1', ${scope.panelRevision}::text, c."id", c."ownerId",
    c."contactName", c."contactMobile", extract(epoch FROM u."mobileVerifiedAt"),
    extract(epoch FROM ${scope.notBefore}::timestamptz)
  )::text, 'UTF8')), 'hex')`;
}
