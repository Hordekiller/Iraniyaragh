import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SalesSourcesReport } from './SalesSourcesReport';

const read = vi.hoisted(() => vi.fn());
vi.mock('@/lib/reports/operational-report-api', () => ({ readSalesSources: read }));

it('loads only on request, retries errors and keeps unknown sales visible', async () => {
  const query = { from: '2026-01-01T00:00:00Z', toExclusive: '2026-01-02T00:00:00Z' };
  read.mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce([
    { source: 'TOROB', orderCount: 2, providerSettled: { amount: '25000', currency: 'IRR' } },
    { source: null, orderCount: 1, providerSettled: { amount: '8000', currency: 'IRR' } },
  ]);
  render(<SalesSourcesReport query={query} />);
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'مشاهدهٔ گزارش کانال‌ها' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
  expect(await screen.findByRole('cell', { name: 'ترب' })).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: 'ثبت نشده' })).toBeInTheDocument();
  expect(read).toHaveBeenLastCalledWith(query, expect.any(AbortSignal));
});
