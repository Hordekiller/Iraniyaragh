import { describe, expect, it, vi } from 'vitest';
import type { InventoryCostCoverage } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { costCoverage } from './inventory-cost-coverage-api';
vi.mock('@/lib/api/client',()=>({apiFetch:vi.fn()}));
vi.mock('@/lib/auth/token-store',()=>({getAccessToken:()=> 'staff'}));
const scope={warehouseId:'wh',variantId:'var'};
const fixture:InventoryCostCoverage={scope,valuationEnabled:false,currency:'IRR',snapshotAt:'2026-12-31T00:00:00.000Z',
  postedPageSubtotalIrr:null,previewPageSubtotalIrr:'20',evidenceRequiredPageCount:1,nextAfterBalanceId:null,items:[
    {balanceId:'a',locationId:'l1',locationCode:'R1',variantId:'var',sku:'sku',productName:'محصول',inventoryUnit:'PIECE',
      onHand:3,knownQuantity:3,unvaluedQuantity:0,status:'VERIFIED_PREVIEW',remainingIrr:'20',method:'FIFO',policyVersion:1,reason:null},
    {balanceId:'b',locationId:'l2',locationCode:'R2',variantId:'var',sku:'sku',productName:'محصول',inventoryUnit:'PIECE',
      onHand:4,knownQuantity:0,unvaluedQuantity:4,status:'EVIDENCE_REQUIRED',remainingIrr:null,method:null,policyVersion:null,reason:'OPENING_EVIDENCE_REQUIRED'},
  ]};
const load=()=>costCoverage(scope,new AbortController().signal);
describe('Inventory cost coverage API projection',()=>{
  it('requests the private read-only endpoint and preserves distinct known/unknown coverage',async()=>{
    vi.mocked(apiFetch).mockResolvedValue({data:fixture});
    expect(await load()).toEqual(fixture);
    expect(apiFetch).toHaveBeenCalledWith('/settings/admin/inventory-cost-policy/coverage?warehouseId=wh&variantId=var',
      expect.objectContaining({method:'GET',token:'staff',signal:expect.any(AbortSignal)}));
  });
  it.each([
    {...fixture,valuationEnabled:true},
    {...fixture,scope:{warehouseId:'other',variantId:'var'}},
    {...fixture,previewPageSubtotalIrr:'0'},
    {...fixture,postedPageSubtotalIrr:'0'},
    {...fixture,evidenceRequiredPageCount:0},
    {...fixture,nextAfterBalanceId:'b'},
    {...fixture,items:[fixture.items[0],{...fixture.items[1],remainingIrr:'0'}]},
    {...fixture,items:[fixture.items[0],{...fixture.items[1],unvaluedQuantity:0}]},
    {...fixture,items:[{...fixture.items[0],method:'OTHER'},fixture.items[1]]},
    {...fixture,items:[{...fixture.items[0],knownQuantity:0},fixture.items[1]]},
    {...fixture,items:[{...fixture.items[0],remainingIrr:'9223372036854775808'},fixture.items[1]]},
  ])('rejects inconsistent scope/amounts rather than display a false accounting value',async data=>{
    vi.mocked(apiFetch).mockResolvedValue({data});
    await expect(load()).rejects.toThrow('Unverified cost coverage');
  });
});
