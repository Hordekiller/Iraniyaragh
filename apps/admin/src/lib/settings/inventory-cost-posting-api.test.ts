import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { costPosting, type CostPosting } from './inventory-cost-posting-api';
vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => 'fixture-token' }));
const scope={warehouseId:'wh',locationId:'loc',variantId:'variant'};
const signal=new AbortController().signal;
const ready:CostPosting={state:'READY',posted:null,method:'FIFO',version:1,opening:true,remainingIrr:'0',acquiredIrr:'0',cogsIrr:'0',approval:'a'.repeat(64)};
describe('Inventory cost posting client validation',()=>{
  beforeEach(()=>vi.mocked(apiFetch).mockReset());
  it('passes exact scope and optional approval only',async()=>{
    vi.mocked(apiFetch).mockResolvedValueOnce({data:ready});
    expect(await costPosting(scope,signal)).toEqual(ready);
    expect(apiFetch).toHaveBeenCalledWith('/settings/admin/inventory-cost-policy/posting',{body:scope,method:'POST',token:'fixture-token',signal});
    const posted={state:'POSTED',posted:{sequence:1,version:1,method:'FIFO',quantity:0,remainingIrr:'0',acquiredIrr:'0',cogsIrr:'0',postedAt:'2026-12-26T14:00:00Z'}};
    vi.mocked(apiFetch).mockResolvedValueOnce({data:posted});
    expect(await costPosting(scope,signal,ready.approval!)).toEqual(posted);
    expect(apiFetch).toHaveBeenLastCalledWith('/settings/admin/inventory-cost-policy/posting',{body:{...scope,approval:ready.approval},method:'POST',token:'fixture-token',signal});
  });
  it('sends only an explicit opening stocktake attestation and demands opening evidence in response',async()=>{
    const evidence={openingStocktakeItemId:'count-row',historyVerified:true as const};
    vi.mocked(apiFetch).mockResolvedValueOnce({data:{...ready,evidencedOpening:true}});
    expect(await costPosting(scope,signal,undefined,evidence)).toMatchObject({evidencedOpening:true});
    expect(apiFetch).toHaveBeenLastCalledWith('/settings/admin/inventory-cost-policy/posting',{body:{...scope,...evidence},method:'POST',token:'fixture-token',signal});
    vi.mocked(apiFetch).mockResolvedValueOnce({data:ready});
    await expect(costPosting(scope,signal,undefined,evidence)).rejects.toThrow('Unverified');
  });
  it.each([
    null,
    {...ready,state:'UNKNOWN'},
    {...ready,posted:undefined},
    {...ready,approval:'bad'},
    {...ready,approval:'a'.repeat(64)+'\n'},
    {...ready,state:'DISABLED'},
    {...ready,remainingIrr:0},
    {...ready,remainingIrr:'0\n'},
    {...ready,method:'fake'},
    {...ready,version:0},
    {...ready,opening:null},
    {state:'BLOCKED',posted:null},
    {state:'POSTED',posted:null},
    {...ready,posted:{sequence:0}},
  ])('fails closed on malformed server evidence %#', async data=>{
    vi.mocked(apiFetch).mockResolvedValueOnce({data});
    await expect(costPosting(scope,signal)).rejects.toThrow('Unverified');
  });
});
