import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryCostCoverage } from '@iranyaragh/contracts';
import { InventoryCostCoveragePanel } from './InventoryCostCoveragePanel';
import { costCoverage } from '@/lib/settings/inventory-cost-coverage-api';
import { listWarehouses } from '@/lib/inventory/warehouses-api';

const auth = vi.hoisted(()=>({user:{userId:'staff',authenticationLevel:'STAFF_MFA',
  permissions:['settings.manage','reports.read','inventory.read','pricing.read']},isRestoring:false}));
vi.mock('@/lib/auth/AuthProvider',()=>({useAuth:()=>auth}));
vi.mock('@/lib/settings/inventory-cost-coverage-api',()=>({costCoverage:vi.fn()}));
vi.mock('@/lib/inventory/warehouses-api',()=>({listWarehouses:vi.fn()}));
const fixture:InventoryCostCoverage={scope:{warehouseId:'w',variantId:null},valuationEnabled:false,currency:'IRR',
  snapshotAt:'2026-12-31T00:00:00.000Z',postedPageSubtotalIrr:null,previewPageSubtotalIrr:'20',evidenceRequiredPageCount:1,
  nextAfterBalanceId:null,items:[
    {balanceId:'a',locationId:'loc-a',locationCode:'A',variantId:'v',sku:'sku',productName:'Fixture product',inventoryUnit:'PIECE',
      onHand:3,knownQuantity:3,unvaluedQuantity:0,status:'VERIFIED_PREVIEW',remainingIrr:'20',method:'FIFO',policyVersion:1,reason:null},
    {balanceId:'b',locationId:'loc-b',locationCode:'B',variantId:'v2',sku:'sku2',productName:'Unknown product',inventoryUnit:'PIECE',
      onHand:4,knownQuantity:0,unvaluedQuantity:4,status:'EVIDENCE_REQUIRED',remainingIrr:null,method:null,policyVersion:null,reason:'OPENING_EVIDENCE_REQUIRED'},
  ]};
async function chooseWarehouse() {
  fireEvent.click(screen.getByRole('button',{name:'دریافت انبارها'}));
  await screen.findByRole('combobox',{name:'انبار گزارش هزینه'});
  fireEvent.mouseDown(screen.getByRole('combobox',{name:'انبار گزارش هزینه'}));
  fireEvent.click(screen.getByRole('option',{name:'انبار واقعی (W)'}));
}
describe('Admin private cost coverage panel',()=>{
  beforeEach(()=>{
    auth.user.permissions=['settings.manage','reports.read','inventory.read','pricing.read'];
    auth.user.authenticationLevel='STAFF_MFA'; auth.isRestoring=false;
    vi.mocked(listWarehouses).mockReset().mockResolvedValue({count:1,items:[{id:'w',code:'W',name:'انبار واقعی',city:null,address:null,isActive:true,createdAt:'',updatedAt:''}]});
    vi.mocked(costCoverage).mockReset().mockResolvedValue(fixture);
  });
  it('does not render or request costs before authentication and all required permissions',()=>{
    auth.isRestoring=true;
    const view=render(<InventoryCostCoveragePanel/>);
    expect(screen.queryByRole('button',{name:'دریافت انبارها'})).toBeNull();
    auth.isRestoring=false; auth.user.permissions=['settings.manage','reports.read','inventory.read']; view.rerender(<InventoryCostCoveragePanel/>);
    expect(screen.queryByRole('button',{name:'دریافت انبارها'})).toBeNull();
    expect(listWarehouses).not.toHaveBeenCalled(); expect(costCoverage).not.toHaveBeenCalled();
  });
  it('loads a real selected warehouse and shows unknown quantities and provisional amounts separately',async()=>{
    render(<InventoryCostCoveragePanel/>); await chooseWarehouse();
    expect(costCoverage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'بررسی هزینه‌های این انبار'}));
    expect(await screen.findByText('پیش‌نمایش مستند (ثبت نشده)')).toBeInTheDocument();
    expect(screen.getByText('هزینه نامعلوم / نیازمند سند')).toBeInTheDocument();
    expect(screen.getByText('مجموع پیش‌نمایش مستند همین صفحه: 20 ریال',{exact:false})).toBeInTheDocument();
    expect(screen.getByText('نامعلوم / بدون مبلغ قابل گزارش',{exact:true})).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:/ثبت قطعی/})).not.toBeInTheDocument();
    expect(costCoverage).toHaveBeenCalledWith({warehouseId:'w'},expect.any(AbortSignal),undefined);
  });
  it('clears previous result on scope change and never displays a raw finance error',async()=>{
    render(<InventoryCostCoveragePanel/>); await chooseWarehouse();
    fireEvent.click(screen.getByRole('button',{name:'بررسی هزینه‌های این انبار'}));
    await screen.findByText('Fixture product');
    fireEvent.change(screen.getByRole('textbox',{name:'شناسه تنوع (اختیاری)'}),{target:{value:'v'}});
    expect(screen.queryByText('Fixture product')).not.toBeInTheDocument();
    vi.mocked(costCoverage).mockRejectedValueOnce(new Error('private finance detail'));
    fireEvent.click(screen.getByRole('button',{name:'بررسی هزینه‌های این انبار'}));
    await waitFor(()=>expect(screen.getByText('اطلاعات قابل تأیید نبود؛ دوباره تلاش کنید.')).toBeInTheDocument());
    expect(screen.queryByText('private finance detail')).not.toBeInTheDocument();
  });
});
