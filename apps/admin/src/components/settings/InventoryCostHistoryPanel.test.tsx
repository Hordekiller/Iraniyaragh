import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { costHistory, type CostHistory } from '@/lib/settings/inventory-cost-history-api';
import { InventoryCostHistoryPanel } from './InventoryCostHistoryPanel';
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
});
