import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { costHistory, type CostHistory } from './inventory-cost-history-api';
vi.mock('@/lib/api/client', () => ({apiFetch: vi.fn()}));
vi.mock('@/lib/auth/token-store', () => ({getAccessToken: () => 'staff'}));
const scope = { warehouseId:'wh', locationId:'loc', variantId:'v' };
const row: CostHistory['items'][number] = {sequence:2, version:1, method:'FIFO', quantity:1, movementCount:2,
  remainingIrr:'9007199254740993', acquiredIrr:'9007199254740993', cogsIrr:'0', opening:false, evidencedOpening:false, postedAt:'2026-12-26T12:00:00Z'};
const page: CostHistory = {scope,balance:{onHand:1,reserved:0,version:2},latestSequence:2,items:[row],nextBeforeSequence:null};
const signal=new AbortController().signal;
const respond=(data:unknown)=>vi.mocked(apiFetch).mockResolvedValueOnce({data} as Awaited<ReturnType<typeof apiFetch>>);
describe('Inventory cost history response integrity',()=>{
  beforeEach(()=>vi.clearAllMocks());
  it('uses authenticated GET and returns IRR beyond safe JavaScript numbers unchanged',async()=>{
    respond(page);
    expect(await costHistory(scope,signal)).toEqual(page);
    expect(apiFetch).toHaveBeenCalledWith('/settings/admin/inventory-cost-policy/posting-history?warehouseId=wh&locationId=loc&variantId=v',{method:'GET',token:'staff',signal});
  });
  it.each([
    {...page, scope:{...scope,variantId:'other'}}, {...page, balance:{onHand:1,reserved:2,version:2}},
    {...page, items:[{...row, remainingIrr:'9223372036854775808'}]}, {...page,items:[{...row, remainingIrr:999}]},
    {...page, items:[row,row]}, {...page,items:[{...row,sequence:1}]}, {...page, nextBeforeSequence:2},
    {...page, latestSequence:null}, {...page, items:[{...row,method:'GUESS'}]}, {...page, items:[{...row,opening:false,evidencedOpening:true}]},
  ])('rejects inconsistent or unsafe financial history %#',async data=>{
    respond(data);await expect(costHistory(scope,signal)).rejects.toThrow('Unverified cost history');
  });
  it('accepts missing stock without implying zero valuation',async()=>{
    const empty={...page,balance:null,latestSequence:null,items:[]}; respond(empty);
    expect(await costHistory(scope,signal)).toEqual(empty);
  });
});
