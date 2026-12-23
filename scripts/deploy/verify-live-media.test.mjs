import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { verifyLiveMedia } from './verify-live-media.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const body = Buffer.from('fixture bytes');
const referencePolicy = { Version:'2012-10-17', Statement:[{ Effect:'Allow', Resource:'arn:aws:s3:::products/public/*' }] };
const entry = () => ({
  key:'published/test.webp', bytes:body.length, sha256:hash(body), contentType:'image/webp',
  contentDisposition:null, cacheControl:'public, max-age=60', contentEncoding:null,
  contentLanguage:'fa', userMetadata:{ checksum:'fixture', revision:'one' },
});
class GetBucketPolicyCommand { constructor(input) { this.input = input; } }
class GetObjectCommand { constructor(input) { this.input = input; } }
function fixture(options={}) {
  const commands = [];
  let policyCalls = 0;
  const base = entry();
  const manifest = options.manifest ?? { version:2, bucket:'products', policy:JSON.stringify(referencePolicy), objects:[base] };
  const client = {
    async send(command, config) {
      assert.ok(config.abortSignal instanceof AbortSignal);
      commands.push({ kind:command.constructor.name, ...command.input });
      assert.equal(command.input.Bucket,'products');
      if (command instanceof GetBucketPolicyCommand) {
        policyCalls++;
        const current = options.policies?.[policyCalls-1] ?? { Statement:[{Resource:'arn:aws:s3:::products/public/*',Effect:'Allow'}], Version:'2012-10-17' };
        return { Policy:typeof current === 'string' ? current : JSON.stringify(current) };
      }
      assert.ok(command instanceof GetObjectCommand,'Only read-only commands are allowed');
      if(options.missing) throw new Error('Missing');
      return {
        Body:Readable.from([body.subarray(0,3),body.subarray(3)]),
        ContentLength:body.length, ContentType:'image/webp', CacheControl:'public, max-age=60',
        ContentLanguage:'fa', Metadata:{revision:'one',checksum:'fixture'},
        ...options.object,
      };
    },
  };
  return { commands, check:()=>verifyLiveMedia({ manifest, expectedBucket:'products', client, GetBucketPolicyCommand, GetObjectCommand, timeoutMs:options.timeoutMs }) };
}
const change = (fields={})=>({...entry(),...fields});
const manifest = (objects,fields={})=>({version:2,bucket:'products',policy:JSON.stringify(referencePolicy),objects,...fields});
test('valid exact compatibility uses only policy GET and streamed object GET',async()=>{
  const f=fixture();assert.equal(await f.check(),1);
  assert.deepEqual(f.commands.map(x=>x.kind),['GetBucketPolicyCommand','GetObjectCommand','GetBucketPolicyCommand']);
  assert.equal(f.commands[1].Key,entry().key);
});
for(const [label, value] of [
  ['version 1',manifest([entry()],{version:1})],
  ['unknown bucket',manifest([entry()],{bucket:'other'})],
  ['missing policy',manifest([entry()],{policy:null})],
  ['invalid policy JSON',manifest([entry()],{policy:'not-json'})],
  ['duplicate key',manifest([entry(),entry()])],
  ['traversal key',manifest([change({key:'../x'})])],
  ['invalid digest',manifest([change({sha256:'x'})])],
  ['unsafe byte count',manifest([change({bytes:Number.MAX_SAFE_INTEGER+1})])],
  ['missing HTTP metadata',manifest([Object.fromEntries(Object.entries(entry()).filter(([k])=>k!=='contentLanguage'))])],
  ['missing user metadata',manifest([change({userMetadata:null})])],
]) test(label+' refuses before storage access',async()=>{
  const f=fixture({manifest:value});await assert.rejects(f.check());assert.equal(f.commands.length,0);
});
test('mismatched live bucket policy refuses before object read',async()=>{
  const f=fixture({policies:[{Version:'different'}]});await assert.rejects(f.check(),/policy differs/);
  assert.deepEqual(f.commands.map(x=>x.kind),['GetBucketPolicyCommand']);
});
for(const [label, object] of [
  ['header length mismatch',{ContentLength:1}],
  ['content type mismatch',{ContentType:'text/html'}],
  ['cache mismatch',{CacheControl:'private'}],
  ['disposition mismatch',{ContentDisposition:'attachment'}],
  ['encoding mismatch',{ContentEncoding:'gzip'}],
  ['language mismatch',{ContentLanguage:'en'}],
  ['user metadata mismatch',{Metadata:{checksum:'wrong'}}],
  ['user metadata extra value',{Metadata:{...entry().userMetadata,extra:'new'}}],
  ['body too short',{Body:Readable.from([body.subarray(0,3)])}],
  ['body too long',{Body:Readable.from([Buffer.concat([body,Buffer.from('x')])])}],
  ['same-length body changed',{Body:Readable.from([Buffer.alloc(body.length,1)])}],
  ['body stream unavailable',{Body:null}],
]) test(label+' refuses without any media mutation',async()=>{
  const f=fixture({object});await assert.rejects(f.check());
  assert.deepEqual(f.commands.map(x=>x.kind),['GetBucketPolicyCommand','GetObjectCommand']);
});
test('read errors fail closed',async()=>{const f=fixture({missing:true});await assert.rejects(f.check());assert.equal(f.commands.length,2);});
test('second policy check refuses drift during verification',async()=>{
  const f=fixture({policies:[referencePolicy,{Version:'changed'}]});await assert.rejects(f.check());assert.equal(f.commands.length,3);
});
test('empty verified manifest still requires two matching policy reads',async()=>{
  const f=fixture({manifest:manifest([])});assert.equal(await f.check(),0);assert.deepEqual(f.commands.map(x=>x.kind),['GetBucketPolicyCommand','GetBucketPolicyCommand']);
});

test('stalled body hits a bounded read deadline without media mutation',async()=>{
  const f=fixture({object:{Body:new Readable({read(){}})},timeoutMs:15});
  await assert.rejects(f.check(),/deadline exceeded/);
  assert.deepEqual(f.commands.map(x=>x.kind),['GetBucketPolicyCommand','GetObjectCommand']);
});
