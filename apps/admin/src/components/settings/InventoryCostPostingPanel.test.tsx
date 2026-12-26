import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryCostPostingPanel } from './InventoryCostPostingPanel';
import { costPosting, type CostPosting } from '@/lib/settings/inventory-cost-posting-api';
const auth = vi.hoisted(() => ({ user: { userId: 'operator-test', permissions: ['settings.manage','reports.read','inventory.read','pricing.read'], authenticationLevel: 'STAFF_MFA' }, isRestoring: false }));
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/settings/inventory-cost-posting-api', () => ({ costPosting: vi.fn() }));
const scope = { warehouseId:'warehouse', locationId:'location', variantId:'variant' };
const ready: CostPosting = { state:'READY', posted:null, version:2, method:'FIFO', opening:false, remainingIrr:'9007199254740993', acquiredIrr:'9007199254740993', cogsIrr:'0', approval:'a'.repeat(64) };
const fill = () => {
  for (const [label,value] of [['شناسه انبار','warehouse'],['شناسه موقعیت','location'],['شناسه تنوع کالا','variant']]) fireEvent.change(screen.getByRole('textbox',{name:label}),{target:{value}});
};
const review = () => fireEvent.click(screen.getByRole('button',{name:'بررسی آخرین ثبت و مانده'}));

describe('Scoped inventory cost posting UI', () => {
  beforeEach(() => {
    auth.user.permissions = ['settings.manage','reports.read','inventory.read','pricing.read'];
    auth.user.authenticationLevel = 'STAFF_MFA';
    vi.mocked(costPosting).mockReset();
  });
  it('never accesses financial data without all four rights and staff MFA', () => {
    auth.user.permissions = ['settings.manage']; const view = render(<InventoryCostPostingPanel />);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    auth.user.permissions.push('reports.read','inventory.read','pricing.read'); auth.user.authenticationLevel = 'CUSTOMER_OTP';
    view.rerender(<InventoryCostPostingPanel />); expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(costPosting).not.toHaveBeenCalled();
  });
  it('shows exact preview without automatic activation; requires explicit checked review', async () => {
    vi.mocked(costPosting).mockResolvedValueOnce(ready).mockResolvedValueOnce({ state:'POSTED', posted:{ sequence:1, version:2, method:'FIFO', quantity:1, remainingIrr:ready.remainingIrr!, acquiredIrr:ready.acquiredIrr!, cogsIrr:'0', postedAt:'2026-12-26T14:00:00Z' }});
    render(<InventoryCostPostingPanel />); fill(); review();
    await screen.findByText('ارزش مانده محاسبه‌شده: 9007199254740993 ریال');
    const confirm = screen.getByRole('button',{name:'ثبت قطعی همین پیش‌نمایش'});
    expect(confirm).toBeDisabled(); expect(costPosting).toHaveBeenCalledExactlyOnceWith(scope,expect.any(AbortSignal),undefined);
    fireEvent.click(screen.getByRole('checkbox')); fireEvent.click(confirm); fireEvent.click(confirm);
    await screen.findByText('ثبت قطعی با پاسخ سرور تأیید شد.');
    expect(costPosting).toHaveBeenCalledTimes(2);
    expect(costPosting).toHaveBeenLastCalledWith(scope,expect.any(AbortSignal),ready.approval);
  });
  it('keeps disabled preview read-only and invalidates on scope change', async () => {
    vi.mocked(costPosting).mockResolvedValue({ ...ready,state:'DISABLED',approval:null });
    render(<InventoryCostPostingPanel />); fill(); review(); await screen.findByText(/ثبت مالی در سرور غیرفعال است/);
    expect(screen.queryByRole('button',{name:'ثبت قطعی همین پیش‌نمایش'})).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox',{name:'شناسه تنوع کالا'}),{target:{value:'different'}});
    expect(screen.queryByText(/ارزش مانده محاسبه‌شده/)).not.toBeInTheDocument();
  });
  it('explains why a legacy nonzero opening is unavailable without suggesting a fabricated stock adjustment', async () => {
    vi.mocked(costPosting).mockResolvedValue({state:'BLOCKED',reason:'OPENING_EVIDENCE_REQUIRED',posted:null});
    render(<InventoryCostPostingPanel />); fill(); review();
    await screen.findByText(/این مسیر قابل استفاده نیست/);
    expect(screen.getByText(/موجودی یا هزینه را برای عبور از کنترل تغییر ندهید/)).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'ثبت قطعی همین پیش‌نمایش'})).not.toBeInTheDocument();
  });
  it('requires a stocktake reference and explicit completeness attestation for a historical opening', async () => {
    vi.mocked(costPosting).mockResolvedValue({...ready,opening:true,evidencedOpening:true});
    render(<InventoryCostPostingPanel />); fill();
    fireEvent.change(screen.getByRole('textbox',{name:/شناسه ردیف شمارش/}),{target:{value:'verified-row'}});
    expect(screen.getByRole('button',{name:'بررسی آخرین ثبت و مانده'})).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox',{name:/تمام تاریخچه/})); review();
    await screen.findByText(/نه بهای فروش گذشته/);
    expect(costPosting).toHaveBeenLastCalledWith(scope,expect.any(AbortSignal),undefined,{openingStocktakeItemId:'verified-row',historyVerified:true});
    expect(screen.getByRole('button',{name:'ثبت قطعی همین پیش‌نمایش'})).toBeDisabled();
  });
  it('requires fresh preview after ambiguous submission failure', async () => {
    vi.mocked(costPosting).mockResolvedValueOnce(ready).mockRejectedValueOnce(new Error('private details'));
    render(<InventoryCostPostingPanel />); fill(); review(); await screen.findByText(/ارزش مانده محاسبه‌شده/);
    fireEvent.click(screen.getByRole('checkbox')); fireEvent.click(screen.getByRole('button',{name:'ثبت قطعی همین پیش‌نمایش'}));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('نتیجه تأیید نشد'));
    expect(screen.queryByText('private details')).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'ثبت قطعی همین پیش‌نمایش'})).not.toBeInTheDocument();
  });
});
