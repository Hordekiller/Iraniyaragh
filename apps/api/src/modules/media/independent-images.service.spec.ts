import { describe, expect, it, vi } from 'vitest';
import { IndependentImagesService } from './independent-images.service';

const input={originalFilename:'clip.mp4',declaredMime:'video/mp4' as const,bytes:100,altText:' آموزش '};
function fixture(){
  const row={id:'media-1',state:'PENDING_UPLOAD',version:1,declaredMime:'video/mp4',declaredBytes:100n,objectKey:'quarantine/fixture.mp4',uploadExpiresAt:new Date(Date.now()+60000),_count:{highlightReferences:0,trustBadgeReferences:0}};
  const tx={$executeRaw:vi.fn(),productMedia:{count:vi.fn(async()=>0),create:vi.fn(async()=>row),findUniqueOrThrow:vi.fn(async()=>row),findFirst:vi.fn(async()=>row),update:vi.fn()}};
  const idempotency={run:vi.fn(async(command:{execute:(tx:unknown)=>Promise<{response:unknown}>})=>(await command.execute(tx)).response)};
  const audit={record:vi.fn()};
  const policy={imageMaxBytes:1000,uploadTtlSeconds:60};
  const storage={presignPut:vi.fn(async()=>({url:'https://example.test/upload',requiredHeaders:{},expiresAt:row.uploadExpiresAt}))};
  return {row,tx,idempotency,audit,storage,service:new IndependentImagesService(tx as never,idempotency as never,audit as never,policy as never,storage as never)};
}
describe('independent highlight media policy',()=>{
  it('locks quota before creating a video and signs only the original bounded input',async()=>{
    const f=fixture();
    const result=await f.service.upload('HIGHLIGHT','staff','key',input);
    expect(f.tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(f.tx.productMedia.count).toHaveBeenCalledWith({where:{assetScope:'HIGHLIGHT',state:{in:['PENDING_UPLOAD','UPLOADED','PROCESSING','READY']}}});
    expect(f.tx.productMedia.create).toHaveBeenCalledWith({data:expect.objectContaining({assetScope:'HIGHLIGHT',kind:'VIDEO',altText:'آموزش',declaredBytes:100n})});
    expect(f.storage.presignPut).toHaveBeenCalledWith(expect.objectContaining({contentType:'video/mp4',bytes:100}));
    expect(result.data.upload.mediaId).toBe('media-1');
  });
  it('blocks quota exhaustion before upload or signing',async()=>{
    const f=fixture();f.tx.productMedia.count.mockResolvedValue(24);
    await expect(f.service.upload('HIGHLIGHT','staff','key',input)).rejects.toMatchObject({response:{code:'MEDIA_LIMIT_EXCEEDED'}});
    expect(f.tx.productMedia.create).not.toHaveBeenCalled();expect(f.storage.presignPut).not.toHaveBeenCalled();
  });
  it.each([0,-1,Infinity,1.5,20*1024*1024+1])('rejects invalid byte count %s before creating an intent',async bytes=>{
    const f=fixture();await expect(f.service.upload('HIGHLIGHT','staff','key',{...input,bytes})).rejects.toMatchObject({response:{code:'VALIDATION_ERROR'}});expect(f.idempotency.run).not.toHaveBeenCalled();
  });
  it('rejects scope mismatch and invalid or blank image metadata',async()=>{
    const f=fixture();
    await expect(f.service.upload('STOREFRONT','staff','key',input)).rejects.toMatchObject({response:{code:'VALIDATION_ERROR'}});
    await expect(f.service.upload('HIGHLIGHT','staff','key',{...input,declaredMime:'image/png'})).rejects.toMatchObject({response:{code:'VALIDATION_ERROR'}});
    await expect(f.service.upload('HIGHLIGHT','staff','key',{...input,altText:' '})).rejects.toMatchObject({response:{code:'VALIDATION_ERROR'}});
  });
  it.each(['PENDING_UPLOAD','PROCESSING'])('refuses archive in %s state',async state=>{
    const f=fixture();f.row.state=state;await expect(f.service.archive('HIGHLIGHT','staff','key','media-1',{expectedVersion:1})).rejects.toMatchObject({response:{code:'MEDIA_NOT_READY'}});
    expect(f.tx.productMedia.update).not.toHaveBeenCalled();
  });
  it('rejects a referenced asset and a stale version, then archives unused READY asset',async()=>{
    const f=fixture();f.row.state='READY';f.row._count.highlightReferences=1;
    await expect(f.service.archive('HIGHLIGHT','staff','key','media-1',{expectedVersion:1})).rejects.toMatchObject({response:{code:'MEDIA_IN_USE'}});
    f.row._count.highlightReferences=0;
    await expect(f.service.archive('HIGHLIGHT','staff','key','media-1',{expectedVersion:2})).rejects.toMatchObject({response:{code:'STALE_VERSION'}});
    await f.service.archive('HIGHLIGHT','staff','key','media-1',{expectedVersion:1});
    expect(f.tx.productMedia.update).toHaveBeenCalledWith({where:{id:'media-1'},data:expect.objectContaining({state:'ARCHIVED',version:{increment:1}})});
    expect(f.audit.record).toHaveBeenCalledWith(expect.objectContaining({action:'highlight.asset.archived'}),f.tx);
  });
  it('does not archive a referenced trust badge image',async()=>{
    const f=fixture();f.row.state='READY';f.row._count.trustBadgeReferences=1;
    await expect(f.service.archive('STOREFRONT','staff','key','media-1',{expectedVersion:1})).rejects.toMatchObject({response:{code:'MEDIA_IN_USE'}});
    expect(f.tx.productMedia.update).not.toHaveBeenCalled();
  });
  it('does not sign an expired intent',async()=>{
    const f=fixture();f.row.uploadExpiresAt=new Date(0);await expect(f.service.upload('HIGHLIGHT','staff','key',input)).rejects.toMatchObject({response:{code:'MEDIA_UPLOAD_EXPIRED'}});expect(f.storage.presignPut).not.toHaveBeenCalled();
  });
});
