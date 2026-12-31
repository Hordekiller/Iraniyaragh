import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryCostCoverage } from '@iranyaragh/contracts';
import { InventoryCostCoveragePanel } from './InventoryCostCoveragePanel';
import { costCoverage } from '@/lib/settings/inventory-cost-coverage-api';
import { listWarehouses } from '@/lib/inventory/warehouses-api';
import { ApiClientError } from '@/lib/api/client';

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

  it('paginates warehouses, labels inactive warehouses and handles an empty page',async()=>{
    vi.mocked(listWarehouses).mockResolvedValueOnce({count:21,items:[{id:'w',code:'W',name:'انبار واقعی',city:null,address:null,isActive:false,createdAt:'',updatedAt:''}]})
      .mockResolvedValueOnce({count:21,items:[]});
    render(<InventoryCostCoveragePanel/>);
    fireEvent.click(screen.getByRole('button',{name:'دریافت انبارها'}));
    const select=await screen.findByRole('combobox',{name:'انبار گزارش هزینه'});
    fireEvent.mouseDown(select);
    fireEvent.click(screen.getByRole('option',{name:'انبار واقعی (W) — غیرفعال'}));
    fireEvent.click(screen.getByRole('button',{name:'انبارهای بیشتر'}));
    expect(await screen.findByText('انباری در این صفحه یافت نشد.')).toBeInTheDocument();
    expect(listWarehouses).toHaveBeenLastCalledWith({offset:20,limit:20},expect.any(AbortSignal));
    fireEvent.click(screen.getByRole('button',{name:'انبارهای قبلی'}));
    await screen.findByRole('combobox',{name:'انبار گزارش هزینه'});
    expect(listWarehouses).toHaveBeenLastCalledWith({offset:0,limit:20},expect.any(AbortSignal));
  });
  it('keeps posted weighted-average costs distinct and loads a subsequent empty page',async()=>{
    vi.mocked(costCoverage).mockResolvedValueOnce({...fixture,postedPageSubtotalIrr:'80',previewPageSubtotalIrr:null,
      evidenceRequiredPageCount:4,nextAfterBalanceId:'e',items:[
        {...fixture.items[0],status:'POSTED_CURRENT',remainingIrr:'80',method:'MOVING_WEIGHTED_AVERAGE'},
        {...fixture.items[1],reason:'PREVIEW_UNAVAILABLE'},
        ...['c','d','e'].map(id=>({...fixture.items[1],balanceId:id,variantId:'v-'+id,sku:'sku-'+id,productName:'Unknown '+id})),
      ]})
      .mockResolvedValueOnce({...fixture,postedPageSubtotalIrr:null,previewPageSubtotalIrr:null,evidenceRequiredPageCount:0,items:[],nextAfterBalanceId:null});
    render(<InventoryCostCoveragePanel/>); await chooseWarehouse();
    fireEvent.click(screen.getByRole('button',{name:'بررسی هزینه‌های این انبار'}));
    expect(await screen.findByText('ثبت قطعی تطبیق‌شده')).toBeInTheDocument();
    expect(screen.getByText('میانگین موزون متحرک / 1')).toBeInTheDocument();
    expect(screen.getByText('برای بررسی جزئیات، از فرم دفتر هزینه استفاده کنید.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'ردیف‌های بعدی'}));
    expect(await screen.findByText('مانده موجودی در این دامنه یافت نشد.')).toBeInTheDocument();
    expect(costCoverage).toHaveBeenLastCalledWith({warehouseId:'w'},expect.any(AbortSignal),'e');
  });
  it('blocks an invalid variant identifier and shows the fresh MFA requirement without private error details',async()=>{
    render(<InventoryCostCoveragePanel/>); await chooseWarehouse();
    const field=screen.getByRole('textbox',{name:'شناسه تنوع (اختیاری)'});
    const submit=screen.getByRole('button',{name:'بررسی هزینه‌های این انبار'});
    fireEvent.change(field,{target:{value:'invalid id'}});
    expect(submit).toBeDisabled();
    expect(costCoverage).not.toHaveBeenCalled();
    fireEvent.change(field,{target:{value:'v'}});
    vi.mocked(costCoverage).mockRejectedValueOnce(new ApiClientError({code:'AUTH_REAUTHENTICATION_REQUIRED',message:'private',requestId:'test',statusCode:401}));
    fireEvent.click(submit);
    expect(await screen.findByText('برای مشاهده هزینه‌های داخلی، تأیید تازه رمز و کد دومرحله‌ای لازم است.')).toBeInTheDocument();
    expect(screen.queryByText('private')).not.toBeInTheDocument();
  });
});
