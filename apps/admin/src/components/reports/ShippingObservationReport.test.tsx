import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api/client';
import { ShippingObservationReport } from './ShippingObservationReport';
import type { ShippingObservationReport as Report } from '@/lib/reports/shipping-observation-report-api';

const read = vi.hoisted(() => vi.fn());
vi.mock('@/lib/reports/shipping-observation-report-api', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/reports/shipping-observation-report-api')>(),
  readShippingObservationReport: read,
}));
const now = '2026-12-27T00:00:00.000Z';
const report: Report = {
  from: '2026-11-28T00:00:00.000Z', toExclusive: '2026-12-28T00:00:00.000Z', gatewayEnvironment: 'sandbox',
  cohort: 'PAID_PREPARED_ORDER_CREATION_UTC', amountBasis: 'LATEST_HISTORICAL_OBSERVATION_PER_ORDER',
  providerVerified: false, financialAdjustmentAuthorized: false,
  counts: {
    cohortOrderCount: '1', unmeasuredOrders: '1', measuredWithoutCurrentAttestation: '0', attestedOrders: '0',
    latestObservedOrders: '0', currentDocumentObservedOrders: '0', historicalOrSupersededObservedOrders: '0',
    observedEstimatedShippingRial: '0', observedShippingDiscountRial: '0', observedCustomerCollectedShippingRial: '0',
    observedActualShippingCostRial: '0', observedGrossVarianceRial: '0', observedMerchantFundingBeforeSettlementRial: '0',
    observedCustomerCollectedOverActualCostRial: '0',
  },
};
const button = () => screen.getByRole('button', { name: 'مشاهده گزارش مستند حمل' });
it('makes no request on mount and shows missing observations as unknown, not zero cost', async () => {
  read.mockResolvedValueOnce(report);
  render(<ShippingObservationReport now={now} />);
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(button());
  expect(await screen.findByText(/مبلغ واقعی نامشخص است، نه صفر/)).toBeInTheDocument();
  expect(screen.queryByRole('table', { name: 'مبالغ مشاهده مالی تاریخی (ریال)' })).not.toBeInTheDocument();
  expect(read).toHaveBeenCalledWith({ from: '2026-11-28', toExclusive: '2026-12-28' }, expect.any(AbortSignal));
});
it.each([403, 404, 503])('does not display synthetic results after HTTP %s', async statusCode => {
  read.mockRejectedValueOnce(new ApiClientError({ code: 'TEST', message: 'Unavailable', requestId: 'fixture', statusCode }));
  render(<ShippingObservationReport now={now} />);
  fireEvent.click(button());
  expect(await screen.findByText(statusCode === 403 ? /مجوز مشاهده مالی و تأیید امنیتی تازه لازم است/ : /سرویس مشاهده مالی حمل هنوز فعال یا در دسترس نیست/)).toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});
it('aborts pending report on range change and rejects stale results', async () => {
  let reply: (value: Report) => void = () => {};
  read.mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
  const view = render(<ShippingObservationReport now={now} />);
  fireEvent.click(button());
  const signal = read.mock.calls[0][1] as AbortSignal;
  fireEvent.change(screen.getByLabelText('از تاریخ ایجاد سفارش (میلادی UTC)'), { target: { value: '2026-12-25' } });
  expect(signal.aborted).toBe(true);
  reply(report);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  view.unmount();
});
it('rejects an invalid date interval before the API and retries explicitly on corrected range', async () => {
  render(<ShippingObservationReport now={now} />);
  fireEvent.change(screen.getByLabelText('از تاریخ ایجاد سفارش (میلادی UTC)'), { target: { value: '2026-01-01' } });
  fireEvent.click(button());
  expect(screen.getByText(/بازه یک تا ۳۱ روزه معتبر/)).toBeInTheDocument();
  expect(read).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('از تاریخ ایجاد سفارش (میلادی UTC)'), { target: { value: '2026-12-25' } });
  read.mockResolvedValueOnce({ ...report, from: '2026-12-25T00:00:00.000Z', counts: {
    ...report.counts, unmeasuredOrders: '0', attestedOrders: '1', latestObservedOrders: '1', currentDocumentObservedOrders: '1',
    observedEstimatedShippingRial: '9007199254740993', observedCustomerCollectedShippingRial: '9007199254740993',
    observedActualShippingCostRial: '9007199254740993',
  } });
  fireEvent.click(button());
  expect(await screen.findByRole('table', { name: 'مبالغ مشاهده مالی تاریخی (ریال)' })).toBeInTheDocument();
  expect(screen.getAllByText('۹٬۰۰۷٬۱۹۹٬۲۵۴٬۷۴۰٬۹۹۳ ریال').length).toBe(3);
});
