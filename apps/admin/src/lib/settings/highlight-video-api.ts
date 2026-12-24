import type { HighlightVideoAssetListResponse,ProductMediaUploadResponse,ProductMediaConfirmResponse } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
import { createIdempotencyKey } from '@/lib/catalog/catalog-api';
const root='/catalog/admin/highlight-videos';
export async function listHighlightVideos(signal?:AbortSignal,selectedId?:string|null){
 return (await apiFetch<HighlightVideoAssetListResponse['data']>(root+(selectedId?'?selectedId='+encodeURIComponent(selectedId):''),{token:getAccessToken(),signal})).data;
}
export async function startHighlightVideo(file:File,altText:string){
 return (await apiFetch<ProductMediaUploadResponse['data']>(root+'/uploads',{token:getAccessToken(),method:'POST',body:{originalFilename:file.name,declaredMime:'video/mp4',bytes:file.size,altText},headers:{'Idempotency-Key':createIdempotencyKey('highlight-video-upload')}})).data.upload;
}
export async function confirmHighlightVideo(id:string){
 return (await apiFetch<ProductMediaConfirmResponse['data']>(root+'/'+encodeURIComponent(id)+'/confirm',{token:getAccessToken(),method:'POST',body:{},headers:{'Idempotency-Key':createIdempotencyKey('highlight-video-confirm')}})).data.media;
}
export async function archiveHighlightVideo(id:string,expectedVersion:number){
 return apiFetch(root+'/'+encodeURIComponent(id)+'/archive',{token:getAccessToken(),method:'POST',body:{expectedVersion},headers:{'Idempotency-Key':createIdempotencyKey('highlight-video-archive')}});
}
