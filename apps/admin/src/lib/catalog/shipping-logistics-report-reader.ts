/** Inactive integration with the existing authenticated catalog GET client.
 * No UI entrypoint is registered; this module contains no mutation path.
 */
import { listProducts, getProduct } from './catalog-api';
import { getSessionRevision } from '@/lib/auth/token-store';
import { readSkuLogisticsReportPage, type LogisticsReportReader } from './shipping-logistics-report';

type SessionReader = Parameters<typeof readSkuLogisticsReportPage>[1];
type ReportQuery = Parameters<typeof readSkuLogisticsReportPage>[2];
const reader = { listProducts, getProduct } satisfies LogisticsReportReader;

export function readAuthenticatedSkuLogisticsReportPage(readSession: SessionReader,
  query: ReportQuery, signal?: AbortSignal) {
  // The auth provider identity and token-store revision must both survive the
  // whole report. A legitimate token refresh within the same session does not
  // change the revision; a new login or logout does.
  const revision = getSessionRevision();
  return readSkuLogisticsReportPage(reader, () => revision === getSessionRevision() ? readSession() : null, query, signal);
}
