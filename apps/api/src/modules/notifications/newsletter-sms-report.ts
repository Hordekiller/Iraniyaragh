import { canonicalSmsIrMessageId } from './sms-ir-message-id';
import type { SmsDeliveryState } from './sms-provider';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
const reportStates: Readonly<Record<number, SmsDeliveryState>> = {
  1: 'handset_delivered', 2: 'handset_not_delivered', 3: 'telecom_processing',
  4: 'telecom_not_reached', 5: 'carrier_received', 6: 'delivery_error', 7: 'blacklisted',
};
export type MarketingReport = { status: 'reported'; state: SmsDeliveryState; cost: string | null } |
  { status: 'unknown' | 'unavailable' | 'rate_limited' };

/** Provider decimal evidence is not an invoice amount or an IRR assertion.
 * Retain only exact, bounded decimal text; never round JSON numbers.
 * Official SDK: https://github.com/IPeCompany/SmsPanelV2.DotNet (Get Sent Message).
 */
export function providerDecimal(value: unknown, source?: string): string | null {
  const raw = typeof value === 'string' ? value : typeof value === 'number' ?
    source ?? '' : '';
  return /^(?:0|[1-9]\d{0,21})(?:\.\d{1,8})?$/u.test(raw) ? raw : null;
}

export async function fetchMarketingReport(
  config: { apiKey: string; timeoutMs: number },
  messageId: string, lineNumber: bigint, claimedAt: Date, fetcher: FetchLike = fetch,
): Promise<MarketingReport> {
  if (canonicalSmsIrMessageId(messageId) !== messageId) return { status: 'unknown' };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), config.timeoutMs);
  try {
    const response = await fetcher('https://api.sms.ir/v1/send/' + messageId, {
      method: 'GET', redirect: 'error', signal: abort.signal,
      headers: { accept: 'application/json', 'x-api-key': config.apiKey },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { status: response.status === 429 ? 'rate_limited' :
        [401, 403, 408].includes(response.status) || response.status >= 500 ? 'unavailable' : 'unknown' };
    }
    if (!response.body) return { status: 'unknown' };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let raw = '', received = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        received += chunk.value.byteLength;
        if (received > 32768) { await reader.cancel(); return { status: 'unknown' }; }
        raw += decoder.decode(chunk.value, { stream: true });
      }
      raw += decoder.decode();
    } finally { reader.releaseLock(); }
    const parse = JSON.parse as (text: string, reviver: (key: string, value: unknown, context?: {source?: string}) => unknown) => unknown;
    // Convert cost in-place in the parsed envelope using the original token;
    // no provider response, phone, message text, or API key is retained or logged.
    const result = parse(raw, (key, value, context) => key === 'cost' ? providerDecimal(value, context?.source) : value) as { status?: unknown; data?: {messageId?: unknown; lineNumber?: unknown; sendDateTime?: unknown; deliveryState?: unknown; cost?: unknown} };
    if (result?.status === 20) return { status: 'rate_limited' };
    if (typeof result?.status === 'number' && result.status >= 10 && result.status <= 14) return { status: 'unavailable' };
    const data = result?.data;
    if (result?.status !== 1 || !data || canonicalSmsIrMessageId(data.messageId) !== messageId ||
        canonicalSmsIrMessageId(data.lineNumber) !== lineNumber.toString() ||
        typeof data.sendDateTime !== 'number' || !Number.isSafeInteger(data.sendDateTime) || data.sendDateTime <= 0 ||
        Math.abs(data.sendDateTime * 1000 - claimedAt.getTime()) > 10 * 60_000 ||
        typeof data.deliveryState !== 'number' || !Number.isInteger(data.deliveryState) || !reportStates[data.deliveryState]) return { status: 'unknown' };
    return { status: 'reported', state: reportStates[data.deliveryState]!, cost: providerDecimal(data.cost) };
  } catch { return { status: 'unavailable' }; }
  finally { clearTimeout(timer); }
}

export function marketingReportEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NEWSLETTER_SMS_REPORT_ENABLED === 'true';
}

const terminal = new Set(['handset_delivered','handset_not_delivered','telecom_not_reached','delivery_error','blacklisted']);
const maxChecks = 8;
type ReportRow = { id: string; providerMessageId: string; reportLineNumber: bigint; claimedAt: Date; reportState: string; reportCheckCount: number };
type ReportDb = Pick<import('../../database/prisma.service').PrismaService, '$queryRaw' | '$executeRaw'>;

/** Read-only provider calls, fenced by a durable global lease and row attempt.
 * Dispatch remains independent. No provider report can change send status or budget.
 */
export async function reconcileMarketingReports(db: ReportDb, config: {apiKey: string; timeoutMs: number},
  now: Date, read = fetchMarketingReport): Promise<void> {
  const lease = await db.$executeRaw`UPDATE "SmsDeliveryPollLease" SET "nextPollAt"=${new Date(now.getTime()+60_000)}
    WHERE id='marketing-dlr' AND "nextPollAt"<=${now}`;
  if (lease !== 1) return;
  const rows = await db.$queryRaw<ReportRow[]>`SELECT id, "providerMessageId","reportLineNumber","claimedAt","reportState","reportCheckCount"
    FROM "NewsletterDelivery" WHERE status='SUBMITTED' AND channel='SMS' AND "reportNextCheckAt"<=${now}
    AND "reportCheckCount"<8 AND "reportState" IN ('accepted','unknown','telecom_processing','carrier_received')
    ORDER BY "reportNextCheckAt",id LIMIT 3`;
  for (const row of rows) {
    const attempts = row.reportCheckCount+1;
    const next = attempts < maxChecks ? new Date(now.getTime()+Math.min(6*3600_000,300_000*2**(attempts-1))) : null;
    const claimed = await db.$executeRaw`UPDATE "NewsletterDelivery" SET "reportCheckCount"=${attempts},
      "reportCheckedAt"=${now},"reportNextCheckAt"=${next},
      "reportState"=CASE WHEN ${attempts}=8 AND "reportState" IN ('accepted','telecom_processing') THEN 'unknown' ELSE "reportState" END
      WHERE id=${row.id} AND status='SUBMITTED' AND "providerMessageId"=${row.providerMessageId}
      AND "reportCheckCount"=${row.reportCheckCount} AND "reportNextCheckAt"<=${now}`;
    if (claimed!==1) continue;
    const result = await read(config,row.providerMessageId,row.reportLineNumber,row.claimedAt);
    let state = row.reportState === 'accepted' ? 'unknown' : row.reportState;
    if (result.status==='reported' && !(state==='carrier_received' && result.state==='telecom_processing')) state=result.state;
    if (attempts===maxChecks && state==='telecom_processing') state='unknown';
    const due = terminal.has(state) ? null : next;
    const cost = result.status==='reported' ? result.cost : null;
    await db.$executeRaw`UPDATE "NewsletterDelivery" SET "reportState"=${state},
      "reportNextCheckAt"=${due}, "providerReportedCost"=COALESCE(${cost}::decimal, "providerReportedCost")
      WHERE id=${row.id} AND status='SUBMITTED' AND "providerMessageId"=${row.providerMessageId} AND "reportCheckCount"=${attempts}`;
    if (result.status==='rate_limited' || result.status==='unavailable') {
      const defer=new Date(now.getTime()+15*60_000);
      await db.$executeRaw`UPDATE "SmsDeliveryPollLease" SET "nextPollAt"=GREATEST("nextPollAt",${defer}) WHERE id='marketing-dlr'`;
      break;
    }
  }
}

export type CampaignReceiptAggregate = { campaignId: string; handsetDelivered: number; handsetNotDelivered: number;
  carrierPending: number; reportUnknown: number; providerCostCount: number; providerCostTotal: string|null };
export async function aggregateMarketingReports(db: ReportDb, campaignIds: string[]): Promise<CampaignReceiptAggregate[]> {
  if (!campaignIds.length) return [];
  return db.$queryRaw<CampaignReceiptAggregate[]>`SELECT "campaignId",
    COUNT(*) FILTER(WHERE "reportState"='handset_delivered')::int AS "handsetDelivered",
    COUNT(*) FILTER(WHERE "reportState" IN ('handset_not_delivered','telecom_not_reached','delivery_error','blacklisted'))::int AS "handsetNotDelivered",
    COUNT(*) FILTER(WHERE "reportState" IN ('accepted','telecom_processing','carrier_received') AND "reportNextCheckAt" IS NOT NULL)::int AS "carrierPending",
    COUNT(*) FILTER(WHERE "reportState" IS NULL OR "reportState"='unknown' OR ("reportState" IN ('accepted','telecom_processing','carrier_received') AND "reportNextCheckAt" IS NULL))::int AS "reportUnknown",
    COUNT("providerReportedCost")::int AS "providerCostCount",
    SUM("providerReportedCost")::text AS "providerCostTotal"
    FROM "NewsletterDelivery" WHERE status='SUBMITTED' AND channel='SMS' AND "campaignId"=ANY(${campaignIds}::text[]) GROUP BY "campaignId"`;
}

export type AlertReceiptAggregate = Omit<CampaignReceiptAggregate, 'campaignId'> & {submitted: number; dispatchUnknown: number; dispatchFailed: number; reportEnabled: boolean};
/** Bounded time window, no recipient-level data and no fabricated provider cost for missing reports. */
export async function aggregateAlertReports(db: ReportDb, now: Date, reportEnabled: boolean): Promise<AlertReceiptAggregate> {
  const [row] = await db.$queryRaw<Omit<AlertReceiptAggregate, 'reportEnabled'>[]>`SELECT
    COUNT(*) FILTER(WHERE status='SUBMITTED')::int AS submitted,
    COUNT(*) FILTER(WHERE status='UNKNOWN')::int AS "dispatchUnknown",
    COUNT(*) FILTER(WHERE status='FAILED')::int AS "dispatchFailed",
    COUNT(*) FILTER(WHERE status='SUBMITTED' AND "reportState"='handset_delivered')::int AS "handsetDelivered",
    COUNT(*) FILTER(WHERE status='SUBMITTED' AND "reportState" IN ('handset_not_delivered','telecom_not_reached','delivery_error','blacklisted'))::int AS "handsetNotDelivered",
    COUNT(*) FILTER(WHERE status='SUBMITTED' AND "reportState" IN ('accepted','telecom_processing','carrier_received') AND "reportNextCheckAt" IS NOT NULL)::int AS "carrierPending",
    COUNT(*) FILTER(WHERE status='SUBMITTED' AND ("reportState" IS NULL OR "reportState"='unknown' OR ("reportState" IN ('accepted','telecom_processing','carrier_received') AND "reportNextCheckAt" IS NULL)))::int AS "reportUnknown",
    COUNT("providerReportedCost")::int AS "providerCostCount",SUM("providerReportedCost")::text AS "providerCostTotal"
    FROM "NewsletterDelivery" WHERE channel='SMS' AND "campaignId" IS NULL
      AND "claimedAt">=${new Date(now.getTime()-30*86400_000)} AND "claimedAt"<=${now}`;
  if (!row) throw new Error('Missing marketing report aggregate');
  return {...row,reportEnabled};
}
