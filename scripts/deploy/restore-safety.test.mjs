import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync, cpSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const source = dirname(fileURLToPath(import.meta.url))
const SHA = 'a'.repeat(40)
const hash = s => createHash('sha256').update(s).digest('hex')
const services = ['api','media-worker','pdf-render-worker','admin','storefront','web','migrate','media-bucket','postgres','redis','object-store','malware-scanner','bale-support-worker']
const container = s => (services.indexOf(s)+1).toString(16).padStart(64,'0')
const mock = String.raw`#!/usr/bin/env python3
import os,sys,json,pathlib,hashlib
args=sys.argv[1:]
name=pathlib.Path(sys.argv[0]).name
root=pathlib.Path(os.environ['FIXTURE'])
case=os.environ.get('CASE','ok')
log=root/'log'
def record(s):
 with log.open('a') as f: f.write(s+'\n')
def out(s): print(s); sys.exit(0)
def fail(): sys.exit(1)
record(name+' '+ ' '.join(args))
SHA='a'*40
migration='20260901000000_test|'+hashlib.sha256(b'SELECT 1;\n').hexdigest()
if name=='git':
 if 'rev-parse' in args: out(SHA)
 if 'merge-base' in args: sys.exit(case=='wrong-ancestor')
 if 'ls-tree' in args: out('apps/api/prisma/migrations/20260901000000_test/migration.sql')
 if 'show' in args: out('SELECT 1;')
 if 'diff' in args: sys.exit(case=='bale-schema')
 fail()
if name=='openssl': out('f'*20)
if name=='df': out('Filesystem 1024-blocks Used Available Capacity Mounted on\nfixture 20000000 1000000 19000000 5% /fixture')
if name!='docker': fail()
services=['api','media-worker','pdf-render-worker','admin','storefront','web','migrate','media-bucket','postgres','redis','object-store','malware-scanner','bale-support-worker']
ids={s:hex(i+1)[2:].rjust(64,'0') for i,s in enumerate(services)}
rev={v:k for k,v in ids.items()}
state_file=root/'state.json'
state=json.loads(state_file.read_text())
if args[0]=='image': out('sha256:'+'d'*64)
if args[0]=='info': out(str(root))
if args[0]=='ps':
 out('\n'.join(state))
if args[0]=='inspect':
 fmt=args[2]; cid=args[3]
 service=rev.get(cid,'unknown')
 if case=='unknown' and service=='pdf-render-worker': service='unexpected'
 if case=='duplicate' and service=='pdf-render-worker': service='media-worker'
 if '.Config.Labels' in fmt: out('fixture '+service+' '+state[cid])
 if '.State.Status' in fmt:
  if case=='writer-restarted' and service=='pdf-render-worker': out('running')
  out(state[cid])
 if '.Config.Image' in fmt: out('ghcr.io/hordekiller/iranyaragh/api:'+SHA)
 if '.Image' in fmt: out('sha256:'+'b'*64)
 fail()
if args[0]=='stop':
 if case=='stop-fail': fail()
 for cid in args[1:]: state[cid]='exited'
 if case=='inventory-change': state['e'*64]='running'
 state_file.write_text(json.dumps(state)); out('')
if args[0]=='compose':
 if '--verify-live-media' not in args or 'scripts/restore-objects.mjs' in args: fail()
 record('READ_ONLY_MEDIA_CHECK')
 if case=='media-fail': fail()
 out('')
if args[0]=='exec':
 if 'sh' in args:
  out('1' if case=='disk-low' else '10000000')
 if 'pg_restore' in args:
  record('RESTORE '+ ' '.join(args)); sys.stdin.read()
  sys.exit(case=='restore-fail')
 sql=' '.join(args)
 if '-i' in args:
  statement=sys.stdin.read()
  record('SQL '+statement.replace('\n',' '))
  sql+=' '+statement
 if 'pg_get_userbyid' in sql: out('f' if case=='owner' else 't')
 if 'pg_database_size' in sql: out('10000000')
 if 'pg_stat_activity' in sql: out('1' if case=='clients' else '0')
 if 'CREATE DATABASE' in sql: sys.exit(case=='create-fail')
 if 'required_media' in sql:
  if case=='media-reference-query-failed': fail()
  out(json.dumps({'key':'missing.jpg' if case=='media-reference-missing' else 'test.jpg',
     'bytes':'9' if case=='media-reference-size' else '5',
     'sha256':'f'*64 if case=='media-reference-hash' else hashlib.sha256(b'bytes').hexdigest()}))
 if "migration_name ||" in sql: out('unmatched' if case=='migration-mismatch' else migration)
 if 'finished_at IS NULL' in sql: out('1' if case=='migration-failed' else '0')
 if 'ALTER DATABASE' in sql: sys.exit(case=='swap-fail')
 fail()
fail()
`
function run(kind='ok', {mode='confirm', prepare, env:extra={}}={}) {
 const root=mkdtempSync(join(tmpdir(),'iy-restore-fixture-'))
 try {
  const scripts=join(root,'scripts/deploy'), infra=join(root,'infrastructure/docker'), bin=join(root,'bin'), backups=join(infra,'backups')
  mkdirSync(scripts,{recursive:true});mkdirSync(join(infra,'releases'),{recursive:true});mkdirSync(bin);mkdirSync(backups)
  cpSync(join(source,'restore-postgres.sh'),join(scripts,'restore-postgres.sh'))
  cpSync(join(source,'backup-image.sh'),join(scripts,'backup-image.sh'))
  cpSync(join(source,'verify-live-media.mjs'),join(scripts,'verify-live-media.mjs'))
  writeFileSync(join(scripts,'verify-backup.sh'),'#!/bin/bash\nset -e\nprintf "VERIFY %s\n" "$*" >> "$FIXTURE/log"\n[[ "$CASE" != verify-fail ]]\ntest -s "$4"\n')
  chmodSync(join(scripts,'verify-backup.sh'),0o755)
  for(const name of ['docker','git','openssl','df']) {const p=join(bin,name); writeFileSync(p,mock);chmodSync(p,0o755)}
  writeFileSync(join(infra,'.env.staging'),'COMPOSE_PROJECT_NAME=fixture\nIMAGE_TAG='+SHA+'\nPOSTGRES_DB=appdb\nPOSTGRES_USER=appuser\nOBJECT_STORAGE_BUCKET=products\nOBJECT_STORAGE_ENDPOINT=http://object-store:9000\n')
  writeFileSync(join(infra,'compose.staging.yml'),'{}')
  writeFileSync(join(infra,'releases',SHA+'.yml'),JSON.stringify({services:{api:{image:'ghcr.io/hordekiller/iranyaragh/api@sha256:'+'c'.repeat(64)}}}))
  writeFileSync(join(infra,'releases',SHA+'.yml.deployed'),'')
  const stamp='20261223T000000Z', dump=join(backups,'iranyaragh-'+stamp+'.dump'),objects=join(backups,'iranyaragh-objects-'+stamp)
  mkdirSync(join(objects,'objects'),{recursive:true});writeFileSync(dump,'fixture dump')
  writeFileSync(dump+'.sha256',hash('fixture dump')+'  iranyaragh-'+stamp+'.dump\n')
  writeFileSync(dump+'.verified','')
  writeFileSync(join(objects,'objects/test.jpg'),'bytes')
  writeFileSync(join(objects,'manifest.json'),JSON.stringify({version:2,bucket:'products',
    policy:JSON.stringify({Version:'2012-10-17',Statement:[]}),objects:[{key:'test.jpg',bytes:5,sha256:hash('bytes'),
      contentType:'image/jpeg',contentDisposition:null,cacheControl:null,contentEncoding:null,contentLanguage:null,userMetadata:{}}]}))
  const state=Object.fromEntries(services.map(s=>[container(s),['migrate','media-bucket'].includes(s)?'exited':'running']))
  if(kind==='no-bale') delete state[container('bale-support-worker')]
  writeFileSync(join(root,'state.json'),JSON.stringify(state))
  prepare?.({dump,objects,infra,root})
  const argv=mode==='legacy'?[dump,'--confirm']:mode==='verify'?[dump,'--verify-only',SHA]:[dump,'--confirm',SHA,'--replace-clean-database']
  const result=spawnSync('bash',[join(scripts,'restore-postgres.sh'),...argv],{encoding:'utf8',env:{...process.env,PATH:bin+':'+process.env.PATH,FIXTURE:root,CASE:kind,ENV_FILE:join(infra,'.env.staging'),COMPOSE_PROJECT_NAME:'',COMPOSE_PROFILES:'',PGDATABASE:'',PGUSER:'',...extra}})
  let log=''
  try{log=readFileSync(join(root,'log'),'utf8')}catch{}
  return {status:result.status,stdout:result.stdout,stderr:result.stderr,log}
 } finally {rmSync(root,{recursive:true,force:true})}
}
const stop = /^docker stop /m
const create=/SQL CREATE DATABASE/
const restore=/^RESTORE /m
const swap=/SQL BEGIN; ALTER DATABASE/
function refused(r, {afterStop=false,afterCreate=false,afterRestore=false}={}) {
 assert.notEqual(r.status,0,r.stdout)
 if(!afterStop) assert.doesNotMatch(r.log,stop,r.stderr)
 if(!afterCreate) assert.doesNotMatch(r.log,create,r.stderr)
 if(!afterRestore) assert.doesNotMatch(r.log,restore,r.stderr)
 assert.doesNotMatch(r.log,swap,r.stderr)
}
test('legacy invocation refuses before commands',()=>refused(run('ok',{mode:'legacy'})))
test('missing checksum refuses before commands',()=>refused(run('ok',{prepare:({dump})=>rmSync(dump+'.sha256')})))
test('missing verification marker refuses',()=>refused(run('ok',{prepare:({dump})=>rmSync(dump+'.verified')})))
test('checksum names another archive refuses',()=>refused(run('ok',{prepare:({dump})=>writeFileSync(dump+'.sha256',hash('fixture dump')+'  other.dump\n')})))
test('archive content mismatch refuses',()=>refused(run('ok',{prepare:({dump})=>writeFileSync(dump,'corrupt')})))
test('missing media manifest refuses',()=>refused(run('ok',{prepare:({objects})=>rmSync(join(objects,'manifest.json'))})))
test('media hash mismatch refuses',()=>refused(run('ok',{prepare:({objects})=>writeFileSync(join(objects,'objects/test.jpg'),'wrong')})))
test('manifest path traversal refuses',()=>refused(run('ok',{prepare:({objects})=>writeFileSync(join(objects,'manifest.json'),JSON.stringify({version:2,bucket:'products',objects:[{key:'../x',bytes:1,sha256:hash('x')}]}))})))
test('foreign bucket refuses',()=>refused(run('ok',{prepare:({objects})=>writeFileSync(join(objects,'manifest.json'),JSON.stringify({version:2,bucket:'other',objects:[]}))})))
test('wrong target ancestry refuses',()=>refused(run('wrong-ancestor')))
test('isolated verifier fails closed',()=>refused(run('verify-fail')))
test('verify-only never stops live services',()=>{const r=run('ok',{mode:'verify'});assert.equal(r.status,0,r.stderr);assert.match(r.log,/VERIFY /);assert.doesNotMatch(r.log,stop);assert.doesNotMatch(r.log,create)})
test('unknown project container refuses',()=>refused(run('unknown')))
test('duplicate project service refuses',()=>refused(run('duplicate')))
test('Bale schema mismatch refuses',()=>refused(run('bale-schema')))
test('unexpected DB owner refuses',()=>refused(run('owner')))
test('disk capacity refuses',()=>refused(run('disk-low')))
test('failed writer stop does not restore',()=>refused(run('stop-fail'),{afterStop:true}))
test('writer restarted refuses before restore',()=>refused(run('writer-restarted'),{afterStop:true}))
test('changed inventory refuses before restore',()=>refused(run('inventory-change'),{afterStop:true}))
test('remaining DB clients are never terminated',()=>refused(run('clients'),{afterStop:true}))
test('failed candidate creation prevents restore',()=>refused(run('create-fail'),{afterStop:true,afterCreate:true}))
test('failed candidate pg_restore never swaps database',()=>refused(run('restore-fail'),{afterStop:true,afterCreate:true,afterRestore:true}))
test('migration mismatch never swaps database',()=>refused(run('migration-mismatch'),{afterStop:true,afterCreate:true,afterRestore:true}))
test('unfinished migration never swaps database',()=>refused(run('migration-failed'),{afterStop:true,afterCreate:true,afterRestore:true}))
for(const kind of ['media-reference-query-failed','media-reference-missing','media-reference-size','media-reference-hash']) {
 test(kind+' refuses before live media verification and DB name swap',()=>{
  const r=run(kind);refused(r,{afterStop:true,afterCreate:true,afterRestore:true});
  assert.doesNotMatch(r.log,/READ_ONLY_MEDIA_CHECK/);
 });
}
test('live-media verification failure leaves original database and bucket unchanged',()=>{
 const r=run('media-fail');refused(r,{afterStop:true,afterCreate:true,afterRestore:true});
 assert.match(r.log,/READ_ONLY_MEDIA_CHECK/);
 assert.doesNotMatch(r.log,/scripts\/restore-objects\.mjs|PutObjectCommand|PutBucketPolicyCommand/);
})
test('successful path retains original and does not restart or DROP',()=>{
 const r=run();assert.equal(r.status,0,r.stderr+'\n'+r.log)
 const stopLine=r.log.match(stop);assert.ok(stopLine)
 const line=r.log.split('\n').find(l=>l.startsWith('docker stop'))
 for(const s of ['api','media-worker','pdf-render-worker','admin','storefront','web','bale-support-worker']) assert.match(line,new RegExp(container(s)))
 for(const s of ['postgres','redis','object-store','malware-scanner']) assert.doesNotMatch(line,new RegExp(container(s)))
 assert.match(r.log,/RESTORE .*--dbname=iy_restore_/)
 assert.match(r.log,/RESTORE .*--exit-on-error --single-transaction/)
 assert.match(r.log,/SQL BEGIN; ALTER DATABASE.*RENAME TO.*COMMIT;/)
 assert.match(r.log,/READ_ONLY_MEDIA_CHECK/);
 assert.ok(r.log.indexOf('required_media') < r.log.indexOf('READ_ONLY_MEDIA_CHECK'));
 assert.ok(r.log.indexOf('READ_ONLY_MEDIA_CHECK') < r.log.indexOf('SQL BEGIN; ALTER DATABASE'));
 assert.doesNotMatch(r.log,/scripts\/restore-objects\.mjs|PutObjectCommand|PutBucketPolicyCommand/);
 assert.doesNotMatch(r.log,/DROP DATABASE|pg_restore.*--clean|docker (?:start|restart)/)
 assert.match(r.stdout,/retained original iy_retained_/)
})
test('base-only project restores without requiring Bale',()=>{
 const r=run('no-bale');assert.equal(r.status,0,r.stderr)
 assert.doesNotMatch(r.log.split('\n').find(l=>l.startsWith('docker stop')),new RegExp(container('bale-support-worker')))
})

test('failed catalog swap never claims success or restarts writers',()=>{
 const r=run('swap-fail');assert.notEqual(r.status,0);assert.match(r.log,/SQL BEGIN; ALTER DATABASE/);assert.doesNotMatch(r.stdout,/Restored target/);assert.doesNotMatch(r.log,/docker (?:restart|start)|DROP DATABASE/)
})

test('failed database swap never mutates the live media bucket',()=>{
 const r=run('swap-fail');assert.notEqual(r.status,0);
 assert.match(r.log,/READ_ONLY_MEDIA_CHECK/);assert.match(r.log,/SQL BEGIN; ALTER DATABASE/);
 assert.doesNotMatch(r.log,/scripts\/restore-objects\.mjs|PutObjectCommand|PutBucketPolicyCommand/);
})
