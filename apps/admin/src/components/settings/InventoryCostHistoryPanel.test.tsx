import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { costHistory, type CostHistory } from '@/lib/settings/inventory-cost-history-api';
import { InventoryCostHistoryPanel } from './InventoryCostHistoryPanel';
import { ApiClientError } from '@/lib/api/client';
vi.mock('@/lib/settings/inventory-cost-history-api',()=>({costHistory:vi.fn()}));
const scope={warehouseId:'w',locationId:'l',variantId:'v'};
const row={sequence:21,version:1,method:'FIFO' as const,quantity:1,movementCount:1,remainingIrr:'9007199254740993',
  acquiredIrr:'9007199254740993',cogsIrr:'0',postedAt:'2026-12-26T12:00:00Z',opening:true,evidencedOpening:true};
const page:CostHistory={scope,balance:{onHand:5,reserved:2,version:5},latestSequence:21,items:[row],nextBeforeSequence:2};
describe('read-only cost history panel',()=>{
  beforeEach(()=>vi.resetAllMocks());
  it('shows exact posted values and distinct physical quantity only on explicit read; supports older page',async()=>{
    vi.mocked(costHistory).mockResolvedValueOnce(page).mockResolvedValueOnce({...page,items:[{...row,sequence:1}],nextBeforeSequence:null});
    render(<InventoryCostHistoryPanel scope={scope} disabled={false}/>);
    expect(costHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'نمایش جدیدترین سوابق قطعی'}));
    await screen.findByRole('table');
    expect(screen.getAllByText('9007199254740993')).toHaveLength(2);
    expect(screen.getByText(/مقدار موجودی فیزیکی فعلی: 5/)).toBeInTheDocument();
    expect(screen.getByText('انتقال ارزش افتتاحیه')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'ثبت‌های قدیمی‌تر'}));
    await screen.findByRole('table');
    expect(costHistory).toHaveBeenLastCalledWith(scope,expect.any(AbortSignal),2);
    expect(screen.queryByRole('button',{name:'ثبت‌های قدیمی‌تر'})).not.toBeInTheDocument();
  });
  it('distinguishes no postings and hides errors',async()=>{
    vi.mocked(costHistory).mockResolvedValueOnce({...page,latestSequence:null,items:[],nextBeforeSequence:null}).mockRejectedValueOnce(new Error('internal'));
    render(<InventoryCostHistoryPanel scope={scope} disabled={false}/>);
    fireEvent.click(screen.getByRole('button',{name:'نمایش جدیدترین سوابق قطعی'}));
    await screen.findByText(/هیچ ثبت مالی قطعی/);
    fireEvent.click(screen.getByRole('button',{name:'نمایش جدیدترین سوابق قطعی'}));
    await screen.findByText(/سوابق ثبت‌شده قابل تأیید نبود/);
    expect(screen.queryByText('internal')).not.toBeInTheDocument();
  });
  it('does not request history while disabled or repeat an in-flight request, and distinguishes a missing balance', async () => {
    let resolve!: (data: CostHistory) => void;
    vi.mocked(costHistory).mockReturnValueOnce(new Promise(r => { resolve = r; }));
    const view = render(<InventoryCostHistoryPanel scope={scope} disabled />);
    const button = screen.getByRole('button', { name: 'نمایش جدیدترین سوابق قطعی' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(costHistory).not.toHaveBeenCalled();
    view.rerender(<InventoryCostHistoryPanel scope={scope} disabled={false} />);
    fireEvent.click(button);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(costHistory).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({ ...page, balance: null, latestSequence: null, items: [], nextBeforeSequence: null }); });
    expect(await screen.findByText(/مانده موجودی یافت نشد/)).toBeInTheDocument();
    expect(button).toBeEnabled();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
  it('labels weighted-average zero openings and regular postings, then distinguishes an empty older page', async () => {
    vi.mocked(costHistory)
      .mockResolvedValueOnce({ ...page, items: [
        { ...row, method: 'MOVING_WEIGHTED_AVERAGE', opening: false, evidencedOpening: false },
        { ...row, sequence: 20, opening: true, evidencedOpening: false, quantity: 0, remainingIrr: '0', acquiredIrr: '0' },
      ] })
      .mockResolvedValueOnce({ ...page, items: [], nextBeforeSequence: null });
    render(<InventoryCostHistoryPanel scope={scope} disabled={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'نمایش جدیدترین سوابق قطعی' }));
    await screen.findByRole('table');
    expect(screen.getByText(/میانگین موزون متحرک/)).toBeInTheDocument();
    expect(screen.getByText('افتتاحیه صفر')).toBeInTheDocument();
    expect(screen.getByText('ثبت دوره')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'ثبت‌های قدیمی‌تر' }));
    expect(await screen.findByText(/در این صفحه ثبت قطعی دیگری وجود ندارد/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
  it('requires fresh MFA on the specific server response and conceals other API diagnostics', async () => {
    vi.mocked(costHistory).mockRejectedValueOnce(new ApiClientError({
      code: 'AUTH_REAUTHENTICATION_REQUIRED', message: 'hidden', statusCode: 401, requestId: 'fixture',
    })).mockRejectedValueOnce(new ApiClientError({
      code: 'FORBIDDEN', message: 'private diagnostic', statusCode: 403, requestId: 'fixture',
    }));
    render(<InventoryCostHistoryPanel scope={scope} disabled={false} />);
    const button = screen.getByRole('button', { name: 'نمایش جدیدترین سوابق قطعی' });
    fireEvent.click(button);
    expect(await screen.findByText(/تأیید تازه رمز و کد دومرحله‌ای لازم است/)).toBeInTheDocument();
    fireEvent.click(button);
    expect(await screen.findByText(/سوابق ثبت‌شده قابل تأیید نبود/)).toBeInTheDocument();
    expect(screen.queryByText(/private diagnostic/)).not.toBeInTheDocument();
  });
  it.each(['success', 'failure'] as const)('aborts an unmounted read and ignores late %s', async outcome => {
    let complete!: () => void;
    vi.mocked(costHistory).mockImplementationOnce(() => new Promise((resolve, reject) => {
      complete = () => outcome === 'success' ? resolve(page) : reject(new Error('late response'));
    }));
    const view = render(<InventoryCostHistoryPanel scope={scope} disabled={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'نمایش جدیدترین سوابق قطعی' }));
    const signal = vi.mocked(costHistory).mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    view.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => complete());
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
