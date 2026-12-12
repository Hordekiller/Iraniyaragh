import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { CustomerTradePanel } from './CustomerTradePanel';

vi.mock('@/lib/api/client', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/api/client')>(), apiFetch: vi.fn() }));
const call = vi.mocked(apiFetch);
const trade = (status: string, version = 1) => ({ data: { trade: { status, version, businessName: 'کارگاه آزمون' } } });
const button = (name: string) => screen.getByRole('button', { name });

describe('CustomerTradePanel', () => {
  beforeEach(() => call.mockReset().mockResolvedValue(trade('PENDING')));

  it('preserves the reviewed version and replays an ambiguous approval', async () => {
    const changed = vi.fn();
    call.mockResolvedValueOnce(trade('PENDING')).mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce(trade('APPROVED', 2));
    render(<CustomerTradePanel id="trade-customer" canReview onChanged={changed} />);
    fireEvent.click(await screen.findByRole('button', { name: 'تأیید همکاری' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ارسال دوبارهٔ همان تصمیم' }));
    await screen.findByText(/تأیید شده/);
    expect(call.mock.calls[1]).toEqual(call.mock.calls[2]);
    expect(call.mock.calls[2]?.[1]?.body).toEqual({ status: 'APPROVED', expectedVersion: 1 });
    expect(changed).toHaveBeenCalledOnce();
  });

  it('blocks a stale decision until reread, then permits revocation of the approved account', async () => {
    call.mockResolvedValueOnce(trade('PENDING'))
      .mockRejectedValueOnce(new ApiClientError({ code: 'VERSION_CONFLICT', statusCode: 409, requestId: 'test-trade', message: 'conflict' }))
      .mockResolvedValueOnce(trade('APPROVED', 3)).mockResolvedValueOnce(trade('REVOKED', 4));
    render(<CustomerTradePanel id="trade-customer" canReview onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'رد درخواست' }));
    fireEvent.click(await screen.findByRole('button', { name: 'دریافت دوباره وضعیت' }));
    fireEvent.click(await screen.findByRole('button', { name: 'لغو دسترسی همکاری' }));
    await screen.findByText(/لغو شده/);
    expect(call.mock.calls[3]?.[1]?.body).toEqual({ status: 'REVOKED', expectedVersion: 3 });
  });

  it('recovers a failed read and provides no actions without review permission', async () => {
    call.mockRejectedValueOnce(new Error('offline'));
    render(<CustomerTradePanel id="trade-customer" canReview={false} onChanged={vi.fn()} />);
    await screen.findByText('وضعیت همکاری دریافت نشد.');
    fireEvent.click(button('دریافت دوباره وضعیت'));
    await screen.findByText(/در انتظار بررسی/);
    expect(screen.queryByRole('button', { name: 'تأیید همکاری' })).not.toBeInTheDocument();
  });
});
