import { createHash } from 'node:crypto';
import { describe,it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync,readFileSync,rmSync,statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertIsolatedTopology, isolatedOverlay, canonicalHost, serviceNames, disabledFlags,localTag,canonicalSchemaDump,schemaMismatchSummary,catalogMismatchSummary,assertProvenSchemaPairs,provenSchemaWitnessSql } from './staging-topology.mjs';
const project='iyr0123456789abcdef',sha='a'.repeat(40),root='/tmp/fixture';
const inputs={project,sha,root};
function fixture() {
  const app={migrate:'api-migrate','media-bucket':'api',api:'api','media-worker':'api','pdf-render-worker':'pdf-render-worker',admin:'admin',storefront:'storefront',web:'web'};
  const side={postgres:'postgres:18-alpine',redis:'redis:7-alpine@sha256:6ab0b6e7381779332f97b8ca76193e45b0756f38d4c0dcda72dbb3c32061ab99','object-store':'rustfs/rustfs:1.0.0','malware-scanner':'clamav/clamav:1.5.5-debian13-slim@sha256:e5e9d956ed5e67841bb82c082f65ffd0057b15d70cbcf3a4524ce2f2ce8fd72e'};
  const vols={postgres:'postgres_data',redis:'redis_data','object-store':'object_store_data','malware-scanner':'malware_signatures'};
  const targets={postgres:'/var/lib/postgresql',redis:'/data','object-store':'/data','malware-scanner':'/var/lib/clamav'};
  const services=Object.fromEntries(serviceNames.map(name=>[name,{
    image:app[name]?localTag(project,sha,app[name]):side[name], networks:{default:name==='web'?{aliases:[canonicalHost]}:null},dns:['127.0.0.1'],
    volumes:vols[name]?[{type:'volume',source:vols[name],target:targets[name]}]:name==='web'?
      [{type:'bind',source:root+'/tls',target:'/etc/nginx/tls',read_only:true},{type:'bind',source:root+'/acme',target:'/var/www/certbot',read_only:true}]:[],
    ...(name==='pdf-render-worker'?{security_opt:['seccomp='+root+'/source/infrastructure/docker/chromium-seccomp.json']}:{}),
    ...(['postgres','redis','object-store'].includes(name)?{healthcheck:{test:['CMD-SHELL','fixture']}}:{}),
    ...(name==='malware-scanner'?{healthcheck:{test:['CMD','clamdcheck.sh']}}:{}),
    environment:{ NODE_ENV:name==='admin'?'production':'staging',APP_ENVIRONMENT:'staging', PUBLIC_WEB_ORIGIN:'https://'+canonicalHost,STOREFRONT_ORIGIN:'https://'+canonicalHost,CORS_ORIGINS:'https://'+canonicalHost,OBJECT_STORAGE_UPLOAD_ENDPOINT:'https://'+canonicalHost,
      ...(name==='postgres'?{POSTGRES_DB:project+'_test',POSTGRES_USER:'iyr',POSTGRES_PASSWORD:'a'.repeat(64)}:{}),
      PAYMENT_PROVIDER_MODE:'disabled', SMS_PROVIDER_MODE:'disabled', ALLOW_DATABASE_SEED:'false',
      DATABASE_URL:'postgresql://iyr:'+'a'.repeat(64)+'@postgres:5432/'+project+'_test?schema=public',
      REDIS_URL:'redis://:'+'a'.repeat(64)+'@redis:6379',OBJECT_STORAGE_ENDPOINT:'http://object-store:9000',
      ...Object.fromEntries(disabledFlags.map(f=>[f,'false'])),
      ...(name==='malware-scanner'?{CLAMAV_NO_FRESHCLAMD:'true'}:{}), ...(name==='storefront'?{APP_ENVIRONMENT:'staging',API_INTERNAL_URL:'http://api:4000'}:{}),
    },
  }]));
  return {name:project,networks:{default:{name:project+'_default',internal:true}},services,
    volumes:Object.fromEntries(Object.values(vols).map(v=>[v,{name:project+'_'+v}]))};
}
describe('isolated staging topology candidate',()=>{
  it('emits the disabled flags through the actual standalone CLI',()=>{
    const path=fileURLToPath(new URL('./staging-topology.mjs',import.meta.url));
    const output=execFileSync(process.execPath,[path,'flags'],{encoding:'utf8'});
    assert.equal(output,disabledFlags.map(flag=>flag+'=false').join('\n')+'\n');
  });
  it('preserves readable archived build source under the private runner umask',()=>{
    const script=readFileSync(fileURLToPath(new URL('./run-isolated-staging.sh',import.meta.url)),'utf8');
    const extraction=script.split('\n').find(line=>line.includes('git archive "$sha"'));
    assert.equal(extraction,'(umask 022; git archive "$sha" | tar --no-same-owner -xf - -C "$source")');
    const folder=mkdtempSync(join(tmpdir(),'iyr-source-mode-'));
    try{
      const fixture=extraction.replace('git archive "$sha"','git archive "$sha" apps/api/prisma.config.mjs');
      const cwd=fileURLToPath(new URL('../..',import.meta.url));
      execFileSync('bash',['-c','set -euo pipefail; umask 077; sha=HEAD; source="$1"; '+fixture+'; test "$(umask)" = 0077','_',folder],{cwd});
      assert.equal(statSync(folder).mode & 0o077,0);
      assert.equal(statSync(join(folder,'apps/api/prisma.config.mjs')).mode & 0o777,0o644);
      assert.equal(statSync(join(folder,'apps/api')).mode & 0o777,0o755);
    } finally {rmSync(folder,{recursive:true,force:true});}
  });
  it('requires explicit Compose reset and offline scanner',()=>{
    const overlay=isolatedOverlay(project);
    assert.match(overlay,/env_file: !override \[\.env.staging\]/);assert.match(overlay,/ports: !reset \[\]/);assert.match(overlay,/internal: true/);assert.match(overlay,/CLAMAV_NO_FRESHCLAMD: "true"/);
    assert.throws(()=>isolatedOverlay('iranyaragh'));assert.equal(assertIsolatedTopology(fixture(),inputs),true);
  });
  it('rejects every configured external provider field on each isolated backend service',()=>{
    const fields = [
      'SMS_IR_API_KEY',
      'ZARINPAL_MERCHANT_ID',
      'GA4_FUNNEL_API_SECRET',
      'GA4_FUNNEL_MEASUREMENT_ID',
      'BALE_BOT_TOKEN',
      'SUPPORT_CHAT_BALE_BOT_TOKEN',
    ];
    for (const service of ['migrate','media-bucket','api','media-worker','pdf-render-worker']) {
      for (const field of fields) {
        const config = fixture();
        config.services[service].environment[field] = 'fixture';
        assert.throws(()=>assertIsolatedTopology(config,inputs),/unexpected external credential/);
      }
    }
  });
  const tamper=[
    c=>c.services.web.ports=[{published:'443',target:443}],
    c=>c.networks.default.internal=false,
    c=>c.networks.default.driver_opts={'com.docker.network.bridge.host_binding_ipv4':'0.0.0.0'},
    c=>c.networks.default.ipam={config:[{subnet:'192.0.2.0/24'}]},
    c=>c.services.api.networks.default={ipv4_address:'192.0.2.10'},
    c=>c.services.api.environment.PUBLIC_BUNDLE_PROMOTION_IDS='fixture',
    c=>c.services.api.environment.LOYALTY_PERCENT_REDEMPTION_ENABLED='true',
    c=>c.services.api.environment.NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED='true',
    c=>c.services.api.environment.NEWSLETTER_WELCOME_COUPON_ENABLED='true',
    c=>c.services.api.environment.NEWSLETTER_SMS_REPORT_ENABLED='true',
    c=>c.services.api.environment.INVENTORY_COST_POSTING_ENABLED='true',
    c=>c.services.api.environment.SHIPPING_V2_DYNAMIC_ENABLED='true',
    c=>c.services.api.environment.HIGHLIGHT_VIDEO_ENABLED='true',
    c=>c.services.api.environment.WEB_STORIES_ENABLED='true',
    c=>c.services['media-worker'].environment.HIGHLIGHT_VIDEO_ENABLED='true',
    c=>c.networks.other={internal:true},
    c=>c.services.api.network_mode='host',
    c=>c.services.api.dns=['8.8.8.8'],
    c=>c.services.api.volumes=[{type:'bind',source:'/var/run/docker.sock'}],
    c=>c.services.web.volumes[0].source='/srv/iranyaragh/tls',
    c=>c.services.api.image='ghcr.io/real/production:latest',
    c=>c.services.api.environment.DATABASE_URL='postgresql://user:pass@remote/db',
    c=>c.services.api.environment.PAYMENT_PROVIDER_MODE='live',
    c=>c.services.api.environment.SHIPPING_DYNAMIC_QUOTES_ENABLED='true',
    c=>c.services.storefront.environment.GA4_FUNNEL_ENABLED='true',
    c=>c.services['malware-scanner'].environment.CLAMAV_NO_FRESHCLAMD='false',
    c=>c.services['malware-scanner'].environment.CLAMAV_NO_CLAMD='true',
    c=>c.services.web.networks.default.aliases=[],
    c=>c.services.extra={},
    c=>c.volumes.postgres_data.external=true,
    c=>delete c.services['pdf-render-worker'].security_opt,
    c=>c.services['pdf-render-worker'].security_opt=['seccomp=unconfined'],
    c=>c.services.postgres.volumes[0].target='/wrong',
    c=>delete c.services['malware-scanner'].healthcheck,
    c=>c.services.api.env_file=['/srv/secret.env'],
    c=>c.services.api.env_file=['/tmp/fixture/source/infrastructure/docker/.env.staging','/tmp/fixture/source/infrastructure/docker/.env.newsletter'],
    c=>c.services.api.environment.NEWSLETTER_SMS_API_KEY='fixture-value',
    c=>c.services.admin.environment.NEWSLETTER_SMS_API_KEY='fixture-value',
    c=>c.services.api.environment.NEWSLETTER_SMS_AUTOMATIC_ALERTS_ENABLED='true',
    c=>c.services.api.environment.NEWSLETTER_SMS_CAMPAIGNS_ENABLED='true',
    c=>c.services.api.environment.PUBLIC_WEB_ORIGIN='https://external.invalid',
    c=>c.services.admin.environment.PAYMENT_PROVIDER_MODE='live',
    c=>c.services.postgres.environment.POSTGRES_DB='real',
  ];
  for (const [i,change] of tamper.entries()) it('rejects unsafe topology '+i,()=>{const c=fixture();change(c);assert.throws(()=>assertIsolatedTopology(c,inputs),/ISOLATION_REFUSED/);});
});
describe('schema-only exact comparison',()=>{
  const ddl = 'CREATE TABLE public.fixture(id integer);\nALTER TABLE public.fixture ADD PRIMARY KEY(id);\n';
  const schema = (key, body=ddl) => '-- pg_dump\n\\restrict '+key+'\n'+body+'\\unrestrict '+key+'\n';
  it('normalizes only matched tool key, not DDL or whitespace',()=>{
    assert.equal(canonicalSchemaDump(schema('ABC123')), canonicalSchemaDump(schema('XYZ987')));
    assert.notEqual(canonicalSchemaDump(schema('ABC123')),canonicalSchemaDump(schema('XYZ987',ddl.replace('PRIMARY KEY','UNIQUE'))));
    assert.notEqual(canonicalSchemaDump(schema('ABC123')),canonicalSchemaDump(schema('XYZ987',ddl+'\n')));
  });
  it('describes first schema difference without exposing SQL or changing parity',()=>{
    const header='-- Name: Fixture; Type: TABLE; Schema: public; Owner: iyr';
    const source=header+'\nCREATE TABLE private_value_a(id int);\n';
    const restored=header+'\nCREATE TABLE private_value_b(id int);\n';
    const report=schemaMismatchSummary(source,restored);
    assert.equal(report.firstDifferentLine,2);
    assert.equal(report.source.statement,'CREATE');
    assert.deepEqual(report.source.object,{name:'Fixture',type:'TABLE',schema:'public'});
    assert.notEqual(report.source.sha256,report.restored.sha256);
    assert.doesNotMatch(JSON.stringify(report),/private_value/);
    assert.deepEqual(schemaMismatchSummary(source,source),{identical:true});
    const runner=readFileSync(fileURLToPath(new URL('./run-isolated-staging.sh',import.meta.url)),'utf8');
    assert.match(runner,/if ! cmp "\$root\/\$db\.schema\.canonical" "\$root\/\$restore\.schema\.canonical"; then[\s\S]*?fail 'unproven PG18 schema or catalog drift'/u);
    assert.match(runner,/cmp .*schema\.canonical.*schema\.canonical.*fail 'independently reparsed schema mismatch'/u);
    assert.match(runner,/cmp .*constraints\.jsonl.*constraints\.jsonl.*fail 'independently reparsed catalog mismatch'/u);
  });
  it('identifies only the exact CreditSaleReturn array-cast diagnostic without relaxing parity',()=>{
    const before = `    CONSTRAINT "CreditSaleReturn_bounds" CHECK ((((kind)::text = ANY ((ARRAY['CANCEL'::character varying, 'RETURN'::character varying])::text[])) AND (amount >= 0)))`;
    const after = `    CONSTRAINT "CreditSaleReturn_bounds" CHECK ((((kind)::text = ANY (ARRAY[('CANCEL'::character varying)::text, ('RETURN'::character varying)::text])) AND (amount >= 0)))`;
    const report = schemaMismatchSummary(before,after);
    assert.equal(report.creditSaleReturnCastOnly,true);
    assert.equal(report.identical,false);
    assert.doesNotMatch(JSON.stringify(report),/character varying|CANCEL|amount/);
    for(const bad of [after.replace('amount >= 0','amount > 0'),after.replace('CreditSaleReturn_bounds','other')]) {
      assert.equal(schemaMismatchSummary(before,bad).creditSaleReturnCastOnly,false);
    }
    assert.equal(schemaMismatchSummary(before.replace('CreditSaleReturn_bounds','other'),after.replace('CreditSaleReturn_bounds','other')).creditSaleReturnCastOnly,false);
    assert.notEqual(canonicalSchemaDump(schema('ABC123',before+'\n')),canonicalSchemaDump(schema('XYZ987',after+'\n')));
  });
  it('counts all positional differences and classifies known, new and unclassified evidence only',()=>{
    const header='-- Name: CreditSaleReturn; Type: TABLE; Schema: public; Owner: iyr';
    const before=`    CONSTRAINT "CreditSaleReturn_bounds" CHECK (kind = ANY ((ARRAY['CANCEL'::character varying, 'RETURN'::character varying])::text[]))`;
    const after=`    CONSTRAINT "CreditSaleReturn_bounds" CHECK (kind = ANY (ARRAY[('CANCEL'::character varying)::text, ('RETURN'::character varying)::text]))`;
    const extraHeader='-- Name: Other; Type: TABLE; Schema: public; Owner: iyr';
    const extraA=before.replace('CreditSaleReturn_bounds','Other_bounds').replace('CANCEL','OTHER');
    const extraB=after.replace('CreditSaleReturn_bounds','Other_bounds').replace('CANCEL','OTHER');
    const a=[header,before,extraHeader,extraA,'-- private_a'].join('\n');
    const b=[header,after,extraHeader,extraB,'-- private_b'].join('\n');
    const result=schemaMismatchSummary(a,b).differences;
    assert.equal(result.positionalDifferenceCount,3);
    assert.equal(result.knownCastCount,1);
    assert.equal(result.unapprovedCastCandidateCount,1);
    assert.equal(result.unclassifiedCount,1);
    assert.doesNotMatch(JSON.stringify(result),/CANCEL|RETURN'|OTHER|private_a|private_b/);
    assert.equal(schemaMismatchSummary(a,b).differences.mismatchLedgerSha256,result.mismatchLedgerSha256);
    const tampered=schemaMismatchSummary([header,before].join('\n'),[header,after.replace('kind =','kind <>')].join('\n')).differences;
    assert.equal(tampered.unclassifiedCount,1);
    const many=schemaMismatchSummary(Array.from({length:40},(_,i)=>'old'+i).join('\n'),Array.from({length:40},(_,i)=>'new'+i).join('\n')).differences;
    assert.equal(many.positionalDifferenceCount,40);assert.equal(many.samples.length,34);assert.equal(many.truncated,true);
    const added=schemaMismatchSummary('one','one\ntwo').differences;
    assert.equal(added.positionalDifferenceCount,1);assert.equal(added.samples[0].leftHash,null);
  });
  it('compares all constraint catalog attributes and never prints definitions',()=>{
    const row={schema:'public',table:'CreditSaleReturn',domain:null,name:'CreditSaleReturn_bounds',type:'c',validated:true,enforced:true,
      keys:[1],definition:`CHECK (kind = ANY ((ARRAY['CANCEL'::character varying, 'RETURN'::character varying])::text[]))`};
    const updated={...row,definition:`CHECK (kind = ANY (ARRAY[('CANCEL'::character varying)::text, ('RETURN'::character varying)::text]))`};
    const other={...row,table:'Other',name:'other_check',definition:'CHECK (private_data > 0)'};
    const lines=(...rows)=>rows.map(r=>JSON.stringify(r)).join('\n')+'\n';
    const result=catalogMismatchSummary(lines(row,other),lines(other,updated));
    assert.equal(result.different,1);
    assert.equal(result.knownCastCount,1);
    assert.equal(result.unclassifiedCount,0);
    assert.doesNotMatch(JSON.stringify(result),/private_data|CANCEL|CHECK/);
    const changed=catalogMismatchSummary(lines(row),lines({...updated,enforced:false}));
    assert.equal(changed.unclassifiedCount,1);
    assert.equal(catalogMismatchSummary(lines(row,other),lines(updated)).unclassifiedCount,1);
    assert.throws(()=>catalogMismatchSummary(lines(row,row),lines(updated)),/duplicate constraint/);
    assert.throws(()=>catalogMismatchSummary('',lines(updated)),/empty constraint/);
  });
  it('rejects unsupported, mismatched and repeated markers',()=>{
    for(const text of [ddl,schema('ABC123').replace('\\unrestrict ABC123','\\unrestrict WRONG'),
      schema('ABC123')+'\\restrict ABC123\n',schema('bad key')]) assert.throws(()=>canonicalSchemaDump(text),/ISOLATION_REFUSED/);
  });
});

describe('closed-list PG18 semantic restore evidence',()=>{
 const m=JSON.parse(readFileSync(new URL('./pg18-proven-schema-pairs.json',import.meta.url),'utf8'));
 const fixtures=()=>({
   schema:{identical:false,source:{lineCount:m.schemaLineCount},restored:{lineCount:m.schemaLineCount},differences:{
      truncated:false,positionalDifferenceCount:m.schemaPairs.length,samples:m.schemaPairs.map(p=>({
        line:p.line,sourceObject:{name:p.table},restoredObject:{name:p.table},leftHash:p.sourceSha256,rightHash:p.restoredSha256}))}},
   catalog:{sourceCount:m.catalogCount,restoredCount:m.catalogCount,different:m.catalogPairs.length,truncated:false,
     mismatchLedgerSha256:m.catalogLedgerSha256,samples:m.catalogPairs.map(({identity,...p})=>({keySha256:createHash('sha256').update(JSON.stringify(identity)).digest('hex'),...p}))}
 });
 it('uses every named public CHECK constraint once as catalog identity',()=>{
   const expected=m.schemaPairs.filter(p=>p.constraint!==null).map(p=>JSON.stringify(['public',p.table,null,p.constraint,'c'])).sort();
   assert.equal(expected.length,33);assert.equal(new Set(expected).size,33);
   assert.deepEqual(m.catalogPairs.map(p=>JSON.stringify(p.identity)).sort(),expected);
 });
 it('accepts only the independently reproduced complete pair set',()=>{
   const {schema,catalog}=fixtures(); assert.equal(assertProvenSchemaPairs(schema,catalog),true);
 });
 it('rejects additional, missing or changed schema differences and reordered evidence',()=>{
   for(const mutate of [s=>s.differences.positionalDifferenceCount++,s=>s.differences.samples.pop(),
       s=>s.differences.samples[3].leftHash='0'.repeat(64),s=>s.differences.samples.reverse(),
       s=>s.restored.lineCount++,s=>s.differences.samples[0].restoredObject.name='Unrelated']) {
     const {schema,catalog}=fixtures();mutate(schema);assert.throws(()=>assertProvenSchemaPairs(schema,catalog));
   }
 });
 it('rejects additional, missing or changed catalog evidence',()=>{
   for(const mutate of [c=>c.sourceCount++,c=>c.different++,c=>c.samples.pop(),c=>c.samples[0].restoredSha256='0'.repeat(64),c=>c.samples.reverse(),c=>c.samples[0].keySha256='0'.repeat(64),
       c=>c.mismatchLedgerSha256='0'.repeat(64),c=>c.truncated=true]){
     const {schema,catalog}=fixtures();mutate(catalog);assert.throws(()=>assertProvenSchemaPairs(schema,catalog));
   }
 });
 it('retains all 23 exact array witnesses, PostgreSQL 18 version gate and 27-case NULL-aware boolean witness',()=>{
   const q=provenSchemaWitnessSql(); assert.equal((q.match(/array_send\(/g)||[]).length,46);
   assert.match(q,/BETWEEN 180000 AND 189999/);assert.match(q,/count\(\*\)=27/);assert.match(q,/IS NOT DISTINCT FROM/);
 });
});
