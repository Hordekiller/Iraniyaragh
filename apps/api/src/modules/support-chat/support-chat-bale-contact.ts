import { Prisma } from '@prisma/client';

export type SupportContactRow = Readonly<{
  mobile: string | null;
  isMobileVerified: boolean;
  mobileVerifiedAt: Date | null;
  status: string;
  deletedAt: Date | null;
  contactName: string | null;
  contactMobile: string | null;
}>;

export function currentSupportMobile(row: SupportContactRow | undefined): string | null {
  return row?.status === 'ACTIVE' && row.deletedAt === null && row.isMobileVerified && row.mobileVerifiedAt &&
    Number.isFinite(row.mobileVerifiedAt.getTime()) && row.mobile &&
    /^\+?[0-9]{10,13}$/u.test(row.mobile) && row.mobile.length <= 13 ? row.mobile : null;
}

export const hasCurrentSupportContact = (row: SupportContactRow | undefined, mobile: string | null) =>
  Boolean(mobile && row?.contactName?.trim() && row.contactMobile === mobile);

// SQL aliases c=SupportConversation, u=User in every caller. This is a gate
// for forwarding, not permission to read contact data outside the worker.
export const baleSupportContactCurrent = Prisma.sql`
  u."status" = 'ACTIVE' AND u."deletedAt" IS NULL AND u."isMobileVerified" AND u."mobileVerifiedAt" IS NOT NULL
  AND u."mobile" = c."contactMobile" AND length(u."mobile") <= 13
  AND u."mobile" ~ '^[+]?[0-9]{10,13}$' AND length(btrim(c."contactName")) > 0
`;

// One DB-only binding to the specific message, current registration,
// verification generation and approved activation cutoff. The marker stores
// no extra copy of contact details. IDs are server-owned; no caller sets it.
// Epoch avoids depending on SQL display/connection timezone formatting.
export function baleSupportContactMarker(messageId: string | Prisma.Sql, cutoff: Date) {
  return Prisma.sql`
    'bale-support-v2:' || encode(sha256(convert_to(jsonb_build_array(
      ${messageId}::text, c."id", c."ownerId", c."contactName", c."contactMobile",
      extract(epoch FROM u."mobileVerifiedAt"), extract(epoch FROM ${cutoff}::timestamptz)
    )::text, 'UTF8')), 'hex')
  `;
}
