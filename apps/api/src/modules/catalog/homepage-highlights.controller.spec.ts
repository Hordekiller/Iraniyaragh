import { describe,expect,it,vi } from 'vitest';
import { REQUIRE_AUTH_LEVEL,REQUIRE_PERMISSION,REQUIRE_FRESH_AUTH } from '../auth/auth.guard';
import { HomepageHighlightsController } from './homepage-highlights.controller';
import { HighlightVideoController } from '../media/highlight-video.controller';

describe('highlights route security',()=>{
 it('leaves only public read anonymous and requires fresh MFA for publishing',()=>{
  expect(Reflect.getMetadata(REQUIRE_AUTH_LEVEL,HomepageHighlightsController.prototype.publicConfig)).toBeUndefined();
  for(const handler of [HomepageHighlightsController.prototype.adminConfig,HomepageHighlightsController.prototype.update]){
   expect(Reflect.getMetadata(REQUIRE_AUTH_LEVEL,handler)).toBe('STAFF_MFA');
   expect(Reflect.getMetadata(REQUIRE_PERMISSION,handler)).toBe('settings.manage');
  }
  expect(Reflect.getMetadata(REQUIRE_FRESH_AUTH,HomepageHighlightsController.prototype.update)).toBe(true);
 });
 it('restricts video routes to staff media roles, requires fresh auth for upload/archive',()=>{
  expect(Reflect.getMetadata(REQUIRE_AUTH_LEVEL,HighlightVideoController)).toBe('STAFF_MFA');
  expect(Reflect.getMetadata(REQUIRE_PERMISSION,HighlightVideoController)).toBe('catalog.media.write');
  expect(Reflect.getMetadata(REQUIRE_PERMISSION,HighlightVideoController.prototype.list)).toBe('catalog.media.read');
  for(const handler of [HighlightVideoController.prototype.upload,HighlightVideoController.prototype.archive])expect(Reflect.getMetadata(REQUIRE_FRESH_AUTH,handler)).toBe(true);
 });
 it('rejects a disabled upload before creating an upload intent',()=>{
  const assets={upload:vi.fn()};
  const c=new HighlightVideoController({} as never,assets as never,{} as never,{get:()=>false} as never);
  expect(()=>c.upload({userId:'staff'} as never,'valid-key-123',{originalFilename:'x.mp4',declaredMime:'video/mp4',bytes:100,altText:'test'})).toThrow();
  expect(assets.upload).not.toHaveBeenCalled();
 });
});
