import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

export const canonicalHost = 'iraniyaragh.com';
export const serviceNames = ['postgres','redis','object-store','migrate','media-bucket','malware-scanner','api','media-worker','pdf-render-worker','admin','storefront','web'];
export const disabledFlags = ['NEWSLETTER_SMS_ENABLED','NEWSLETTER_SMS_CAMPAIGNS_ENABLED','NEWSLETTER_SMS_AUTOMATIC_ALERTS_ENABLED','NEWSLETTER_WELCOME_SMS_ENABLED','SMS_IR_SHIPMENT_TRACKING_ENABLED','SMS_IR_ORDER_STATUS_ENABLED','SMS_IR_DELIVERY_REPORT_ENABLED','WEB_STORIES_ENABLED','HIGHLIGHT_VIDEO_ENABLED','SHIPPING_DYNAMIC_QUOTES_ENABLED','SHIPPING_V2_DYNAMIC_ENABLED','TOROB_PRODUCT_API_ENABLED','GA4_FUNNEL_ENABLED','GA4_FUNNEL_STAGING_MODE','GA4_FUNNEL_PRIVACY_APPROVED','SMS_IR_TEST_SEND_ENABLED','SUPPORT_CHAT_ENABLED','SUPPORT_CHAT_BALE_OUTBOX_ENABLED','SUPPORT_CHAT_BALE_POLLING_ENABLED','SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED','SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED','SUPPORT_CHAT_BALE_PANEL_ENABLED','SUPPORT_CHAT_BALE_LAUNCHER_COMMISSIONED','SUPPORT_CHAT_BALE_TEXT_FORWARDING','ANDROID_PAYMENT_RETURN_ENABLED','ORDER_EXPIRY_ENABLED',
  'INVENTORY_COST_POSTING_ENABLED',
  'NEWSLETTER_SMS_REPORT_ENABLED','NEWSLETTER_WELCOME_COUPON_ENABLED','NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED','LOYALTY_PERCENT_REDEMPTION_ENABLED',
];
const applications = {migrate:'api-migrate','media-bucket':'api',api:'api','media-worker':'api','pdf-render-worker':'pdf-render-worker',admin:'admin',storefront:'storefront',web:'web'};
const sidecars = {
  postgres:'postgres:18-alpine',
  redis:'redis:7-alpine@sha256:6ab0b6e7381779332f97b8ca76193e45b0756f38d4c0dcda72dbb3c32061ab99',
  'object-store':'rustfs/rustfs:1.0.0',
  'malware-scanner':'clamav/clamav:1.5.5-debian13-slim@sha256:e5e9d956ed5e67841bb82c082f65ffd0057b15d70cbcf3a4524ce2f2ce8fd72e',
};
const requiredVolumes = { postgres:'postgres_data',redis:'redis_data','object-store':'object_store_data','malware-scanner':'malware_signatures' };
const volumeTargets = { postgres:'/var/lib/postgresql',redis:'/data','object-store':'/data','malware-scanner':'/var/lib/clamav' };
const canonicalOrigin = 'https://'+canonicalHost;
const fail = label => { throw new Error('ISOLATION_REFUSED: '+label); };
const keysEqual = (value, names) => value && Object.keys(value).sort().join(',') === [...names].sort().join(',');
const empty = value => value == null || (Array.isArray(value) && value.length === 0) || (typeof value === 'object' && Object.keys(value).length === 0);
function validateIdentity(project,sha) {
  if (!/^iyr[0-9a-f]{16}$/u.test(project) || !/^[0-9a-f]{40}$/u.test(sha)) fail('invalid project or SHA');
}
export function localTag(project,sha,image) {
  validateIdentity(project,sha);
  if (!Object.values(applications).includes(image)) fail('unexpected application image');
  return 'local/'+project+'/iranyaragh/'+image+':'+sha;
}

/** Compose must support the reset tag. A parser refusal is a blocker, not a reason to run the base topology. */
export function isolatedOverlay(project) {
  if (!/^iyr[0-9a-f]{16}$/u.test(project)) fail('invalid project');
  return [
    'networks:', '  default:', '    name: '+project+'_default', '    internal: true', 'services:',
    ...serviceNames.flatMap(name => [
      '  '+name+':', '    dns:', '      - 127.0.0.1',
      ...(['api','media-worker'].includes(name) ? ['    env_file: !override [.env.staging]'] : []),
      ...(name === 'web' ? ['    ports: !reset []','    networks:','      default:','        aliases:','          - '+canonicalHost] : []),
      ...(name === 'malware-scanner' ? ['    environment:', '      CLAMAV_NO_FRESHCLAMD: "true"'] : []),
    ]),
    '',
  ].join('\n');
}

/** Validate the actual Compose-resolved JSON before building or starting anything. */
export function assertIsolatedTopology(cfg,{project,sha,root}) {
  validateIdentity(project,sha);
  if (!cfg || cfg.name !== project || !keysEqual(cfg.services, serviceNames)) fail('unexpected services/project');
  if (!keysEqual(cfg.networks,['default']) || cfg.networks.default.name !== project+'_default' ||
      cfg.networks.default.internal !== true || cfg.networks.default.external ||
      (cfg.networks.default.driver && cfg.networks.default.driver !== 'bridge') || !empty(cfg.networks.default.driver_opts) || !empty(cfg.networks.default.ipam)) fail('noninternal/external network');
  if (!keysEqual(cfg.volumes,Object.values(requiredVolumes))) fail('unexpected named volumes');
  for (const [name,volume] of Object.entries(cfg.volumes)) {
    if (volume.external || volume.name !== project+'_'+name || (volume.driver && volume.driver !== 'local') || !empty(volume.driver_opts)) fail('nonlocal/shared volume');
  }
  for (const [name,s] of Object.entries(cfg.services)) {
    if (!empty(s.ports) || s.network_mode || s.privileged || s.pid || s.ipc ||
        !empty(s.devices) || !empty(s.cap_add) || !empty(s.extra_hosts) || !empty(s.external_links) ||
        !empty(s.links) || !empty(s.volumes_from) || !empty(s.secrets) || !empty(s.configs) ||
        s.container_name || s.build || !keysEqual(s.networks,['default'])) fail('unsafe service topology: '+name);
    if (!Array.isArray(s.dns) || s.dns.length !== 1 || s.dns[0] !== '127.0.0.1') fail('uncontained DNS: '+name);
    const expectedImage = applications[name] ? localTag(project,sha,applications[name]) : sidecars[name];
    if (s.image !== expectedImage) fail('unexpected image: '+name);
    if (Object.keys(s.networks.default ?? {}).some(key => key !== 'aliases')) fail('unexpected network endpoint options: '+name);
    if (name === 'web' && (s.networks.default?.aliases?.length !== 1 || s.networks.default.aliases[0] !== canonicalHost)) fail('canonical alias missing/unexpected');
    if (name !== 'web' && !empty(s.networks.default?.aliases)) fail('unexpected alias: '+name);
    if (name === 'pdf-render-worker') {
      if (!Array.isArray(s.security_opt) || s.security_opt.length !== 1 ||
          s.security_opt[0] !== 'seccomp='+resolve(root,'source/infrastructure/docker/chromium-seccomp.json')) fail('missing/unsafe PDF sandbox: '+name);
    } else if (!empty(s.security_opt)) fail('unexpected security options: '+name);
    const expectedEnvFile = resolve(root,'source/infrastructure/docker/.env.staging');
    if (!empty(s.env_file) && (!Array.isArray(s.env_file) || s.env_file.length !== 1 ||
      (typeof s.env_file[0] === 'string' ? s.env_file[0] : s.env_file[0]?.path) !== expectedEnvFile)) fail('unexpected env file: '+name);
    const mounts = s.volumes ?? [];
    if (name === 'web') {
      const expected = new Map([
        ['/etc/nginx/tls',resolve(root,'tls')],
        ['/var/www/certbot',resolve(root,'acme')],
      ]);
      if (mounts.length !== expected.size || mounts.some(m=>m.type !== 'bind' || m.read_only !== true || expected.get(m.target) !== m.source)) fail('unsafe web mount');
    } else if (requiredVolumes[name]) {
      if (mounts.length !== 1 || mounts[0].type !== 'volume' || mounts[0].source !== requiredVolumes[name] ||
          mounts[0].target !== volumeTargets[name] || mounts[0].read_only === true) fail('unsafe data mount');
    } else if (mounts.length) fail('unexpected mount: '+name);
    const env = s.environment ?? {};
    if (env.NEWSLETTER_SMS_API_KEY) fail('unexpected external newsletter credential: '+name);
    if (name === 'malware-scanner' && (env.CLAMAV_NO_FRESHCLAMD !== 'true' || env.CLAMAV_NO_CLAMD === 'true' ||
        !Array.isArray(s.healthcheck?.test) || s.healthcheck.test.join(' ') !== 'CMD clamdcheck.sh' || s.healthcheck.disable)) fail('offline scanner configuration/health');
    if (['postgres','redis','object-store'].includes(name) &&
      (!Array.isArray(s.healthcheck?.test) || s.healthcheck.test[0] !== 'CMD-SHELL' || s.healthcheck.disable)) fail('missing dependency healthcheck: '+name);
    if (name === 'postgres' && (env.POSTGRES_DB !== project+'_test' || env.POSTGRES_USER !== 'iyr' ||
      !/^[a-f0-9]{64}$/u.test(env.POSTGRES_PASSWORD ?? ''))) fail('unexpected PostgreSQL target');
    if (name === 'admin' && (env.NODE_ENV !== 'production' || env.APP_ENVIRONMENT !== 'staging' ||
        env.SMS_PROVIDER_MODE !== 'disabled' || env.PAYMENT_PROVIDER_MODE !== 'disabled' ||
        (disabledFlags.some(flag=>env[flag] !== 'false') || env.PUBLIC_BUNDLE_PROMOTION_IDS))) fail('admin not isolated');
    if (['migrate','media-bucket','api','media-worker','pdf-render-worker'].includes(name)) {
      if (env.NODE_ENV !== 'staging' || env.PAYMENT_PROVIDER_MODE !== 'disabled' || env.SMS_PROVIDER_MODE !== 'disabled' ||
          (disabledFlags.some(flag=>env[flag] !== 'false') || env.PUBLIC_BUNDLE_PROMOTION_IDS) || env.ALLOW_DATABASE_SEED !== 'false' ||
          !/^postgresql:\/\/iyr:[a-f0-9]{64}@postgres:5432\/iyr[0-9a-f]{16}_test\?schema=public$/u.test(env.DATABASE_URL ?? '') ||
          !env.DATABASE_URL.includes('/'+project+'_test?') ||
          !/^redis:\/\/:[a-f0-9]{64}@redis:6379$/u.test(env.REDIS_URL ?? '') ||
          env.OBJECT_STORAGE_ENDPOINT !== 'http://object-store:9000' || env.PUBLIC_WEB_ORIGIN !== canonicalOrigin ||
          env.STOREFRONT_ORIGIN !== canonicalOrigin || env.CORS_ORIGINS !== canonicalOrigin ||
          env.OBJECT_STORAGE_UPLOAD_ENDPOINT !== canonicalOrigin) fail('provider/database/cache not isolated: '+name);
      for (const key of [
        'SMS_IR_API_KEY',
        'ZARINPAL_MERCHANT_ID',
        'GA4_FUNNEL_API_SECRET',
        'GA4_FUNNEL_MEASUREMENT_ID',
        'BALE_BOT_TOKEN',
        'SUPPORT_CHAT_BALE_BOT_TOKEN',
      ]) {
        if (env[key]) fail('unexpected external credential: '+name);
      }
    }
    if (name === 'storefront' && (env.APP_ENVIRONMENT !== 'staging' || env.API_INTERNAL_URL !== 'http://api:4000' || env.PUBLIC_WEB_ORIGIN !== canonicalOrigin ||
        ['GA4_FUNNEL_ENABLED','GA4_FUNNEL_STAGING_MODE','ANDROID_PAYMENT_RETURN_ENABLED'].some(flag=>env[flag] !== 'false'))) fail('storefront not isolated');
  }
  return true;
}

/** PostgreSQL emits one paired random psql restriction key; normalize ONLY
 * that value. Any other DDL, ACL, owner, comment, index, trigger or enum
 * difference is a failure, even if a tool happens to reorder equivalent DDL.
 */
export function canonicalSchemaDump(text) {
  if (typeof text !== 'string') fail('schema dump missing');
  const lines = text.split('\n');
  const controls = lines.flatMap((line,index)=>/^\\(?:un)?restrict(?:\s|$)/u.test(line)?[{line,index}]:[]);
  if (controls.length !== 2) fail('unsupported schema dump restrict markers');
  const begin = /^\\restrict ([A-Za-z0-9]+)$/u.exec(controls[0].line);
  const end = /^\\unrestrict ([A-Za-z0-9]+)$/u.exec(controls[1].line);
  if (!begin || !end || begin[1] !== end[1]) fail('schema dump restrict pair invalid');
  lines[controls[0].index] = '\\restrict PG_DUMP_GENERATED_KEY';
  lines[controls[1].index] = '\\unrestrict PG_DUMP_GENERATED_KEY';
  return lines.join('\n');
}

// Enumerate every positional difference without printing raw DDL or values.
// Candidate classifications are evidence only and do not authorize normalization.
export function exhaustiveSchemaDifferences(source, restored) {
  const a=source.split('\n'), b=restored.split('\n');
  let ma=null,mb=null,total=0,known=0,candidates=0;
  const samples=[], tally=createHash('sha256');
  const hash=value=>createHash('sha256').update(value).digest('hex');
  const header=/^-- Name: ([A-Za-z0-9_ .,"()-]{1,160}); Type: ([A-Z_ ]{1,40}); Schema: ([A-Za-z0-9_-]{1,80}); Owner: [A-Za-z0-9_-]{1,80}$/u;
  const nextHeader=(line,previous)=>{
    if(!line?.startsWith('-- Name: '))return previous;
    const m=header.exec(line);
    return m?{name:m[1],type:m[2],schema:m[3]}:null;
  };
  const check=/^\s*CONSTRAINT "([A-Za-z0-9_]{1,128})" CHECK\s/u;
  const sourceCast=/\(\(ARRAY\[('[A-Za-z0-9_-]{1,128}'::character varying(?:, '[A-Za-z0-9_-]{1,128}'::character varying){0,31})\]\)::text\[\]\)/gu;
  const knownHash=hash("'CANCEL'::character varying, 'RETURN'::character varying");
  for(let j=0;j<Math.max(a.length,b.length);j++){
    const l=a[j],r=b[j];
    ma=nextHeader(l,ma);mb=nextHeader(r,mb);
    if(l===r)continue;
    total++;
    const name=check.exec(l??'')?.[1];
    const same=ma&&mb&&ma.type==='TABLE'&&ma.schema==='public'&&JSON.stringify(ma)===JSON.stringify(mb)&&name&&name===check.exec(r??'')?.[1];
    const captures=[];
    const deduced=same&&l.length<=65536?l.replace(sourceCast,(_m,items)=>{
      captures.push(hash(items));
      return '(ARRAY['+items.split(', ').map(item=>'('+item+')::text').join(', ')+'])';
    }):null;
    const candidate=Boolean(same&&captures.length>0&&captures.length<=8&&deduced===r);
    const knownCast=Boolean(candidate&&name==='CreditSaleReturn_bounds'&&ma.name==='CreditSaleReturn'&&captures.length===1&&captures[0]===knownHash);
    known+=Number(knownCast);candidates+=Number(candidate&&!knownCast);
    const entry={line:j+1,leftHash:l===undefined?null:hash(l),rightHash:r===undefined?null:hash(r),
      sourceObject:ma,restoredObject:mb,constraint:candidate?name:null,
      kind:knownCast?'known-cast-only':candidate?'unapproved-cast-candidate':'unclassified',castHashes:candidate?captures:[]};
    tally.update(JSON.stringify(entry)+'\n');
    if(samples.length<34)samples.push(entry);
  }
  return {positionalDifferenceCount:total,knownCastCount:known,unapprovedCastCandidateCount:candidates,
    unclassifiedCount:total-known-candidates,sampleCount:samples.length,truncated:total>samples.length,
    mismatchLedgerSha256:tally.digest('hex'),samples};
}

// Diagnostic only: never output SQL, data, raw identifiers outside ordinary
// pg_dump metadata, or relax the independent byte-for-byte comparison.
export function schemaMismatchSummary(source, restored) {
  if (typeof source !== 'string' || typeof restored !== 'string') fail('schema inputs missing');
  if (source === restored) return { identical: true };
  const a = source.split('\n'), b = restored.split('\n');
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const describe = lines => {
    const line = lines[i];
    const statement = line === undefined ? 'EOF' : line.trim() === '' ? 'blank' :
      /^(CREATE|ALTER|DROP|COMMENT|GRANT|REVOKE|SET|SELECT|COPY|INSERT)(?:\s|$)/u.exec(line)?.[1] ??
      (line.startsWith('--') ? 'comment' : 'other');
    let object = null;
    for (let n = Math.min(i, lines.length - 1); n >= 0 && n >= i - 200; n--) {
      const header = /^-- Name: ([A-Za-z0-9_ .,"()-]{1,160}); Type: ([A-Z_ ]{1,40}); Schema: ([A-Za-z0-9_-]{1,80}); Owner: [A-Za-z0-9_-]{1,80}$/u.exec(lines[n]);
      if (header) { object = {name:header[1],type:header[2],schema:header[3]}; break; }
    }
    return {lineCount:lines.length,statement,object};
  };
  const hash = value => createHash('sha256').update(value).digest('hex');
  // PostgreSQL can deparse varchar IN as a cast of an array, then after
  // recreating the constraint as casts of its individual elements. Recognize
  // only the exact known synthetic CreditSaleReturn CHECK line and only when
  // every remaining character is equal. This is evidence, not normalization.
  const from = "((ARRAY['CANCEL'::character varying, 'RETURN'::character varying])::text[])";
  const to = "(ARRAY[('CANCEL'::character varying)::text, ('RETURN'::character varying)::text])";
  const left = a[i], right = b[i];
  const creditSaleReturnCastOnly = typeof left === 'string' && typeof right === 'string' &&
    /^\s*CONSTRAINT "CreditSaleReturn_bounds" CHECK\s/u.test(left) && left.includes(from) &&
    left.indexOf(from) === left.lastIndexOf(from) && left.replace(from, to) === right;
  return {identical:false,firstDifferentLine:i+1,creditSaleReturnCastOnly,differences:exhaustiveSchemaDifferences(source,restored),source:{sha256:hash(source),...describe(a)},restored:{sha256:hash(restored),...describe(b)}};
}

// Compare every constraint record independently of pg_dump ordering.
// Never emit raw definitions; any unmatched difference remains unclassified.
export function catalogMismatchSummary(source,restored){
  const hash=value=>createHash('sha256').update(value).digest('hex');
  const read=text=>{
    const result=new Map();
    for(const line of text.split('\n').filter(Boolean)){
      const row=JSON.parse(line);
      if(!row||row.schema!=='public'||typeof row.name!=='string'||typeof row.definition!=='string')fail('invalid constraint evidence');
      const key=JSON.stringify([row.schema,row.table,row.domain,row.name,row.type]);
      if(result.has(key))fail('duplicate constraint evidence');
      result.set(key,row);
    }
    if(!result.size)fail('empty constraint evidence');
    return result;
  };
  const a=read(source),b=read(restored),samples=[];
  const from="((ARRAY['CANCEL'::character varying, 'RETURN'::character varying])::text[])";
  const to="(ARRAY[('CANCEL'::character varying)::text, ('RETURN'::character varying)::text])";
  let different=0,known=0;
  const ledger=createHash('sha256');
  for(const key of [...new Set([...a.keys(),...b.keys()])].sort()){
    const left=a.get(key),right=b.get(key);
    if(JSON.stringify(left)===JSON.stringify(right))continue;
    different++;
    const castOnly=Boolean(left&&right&&left.table==='CreditSaleReturn'&&left.name==='CreditSaleReturn_bounds'&&left.type==='c'&&
      left.definition.includes(from)&&left.definition.indexOf(from)===left.definition.lastIndexOf(from)&&
      JSON.stringify({...left,definition:left.definition.replace(from,to)})===JSON.stringify(right));
    known+=Number(castOnly);
    const item={keySha256:hash(key),sourceSha256:left?hash(JSON.stringify(left)):null,restoredSha256:right?hash(JSON.stringify(right)):null,castOnly};
    ledger.update(JSON.stringify(item)+'\n');
    if(samples.length<33)samples.push(item);
  }
  return {sourceCount:a.size,restoredCount:b.size,different,knownCastCount:known,unclassifiedCount:different-known,
    truncated:different>samples.length,mismatchLedgerSha256:ledger.digest('hex'),samples};
}

// This narrowly scoped exception is only for the isolated synthetic restore.
// Every recorded raw and catalog difference must match an independently
// reproduced PG18.7 pair; a clean schema-only SQL reparse and live SQL
// witnesses must also pass in run-isolated-staging.sh.
const proven = JSON.parse(readFileSync(new URL('./pg18-proven-schema-pairs.json', import.meta.url),'utf8'));
export function assertProvenSchemaPairs(schema, catalog) {
  const d = schema.differences;
  if (!d || schema.identical || schema.source.lineCount!==proven.schemaLineCount ||
      schema.restored.lineCount!==proven.schemaLineCount ||
      d.truncated || d.positionalDifferenceCount!==proven.schemaPairs.length ||
      d.samples.length!==proven.schemaPairs.length) fail('unexpected raw schema difference count');
  for (let i=0;i<proven.schemaPairs.length;i++) {
    const actual=d.samples[i], expected=proven.schemaPairs[i];
    if (actual.line!==expected.line || actual.sourceObject?.name!==expected.table ||
        actual.restoredObject?.name!==expected.table ||
        actual.leftHash!==expected.sourceSha256 || actual.rightHash!==expected.restoredSha256) fail('unproven schema line pair');
  }
  if (catalog.sourceCount!==proven.catalogCount || catalog.restoredCount!==proven.catalogCount ||
      catalog.different!==proven.catalogPairs.length || catalog.truncated ||
      catalog.samples.length!==proven.catalogPairs.length ||
      catalog.mismatchLedgerSha256!==proven.catalogLedgerSha256) fail('unexpected catalog difference count or ledger');
  for (let i=0;i<proven.catalogPairs.length;i++) {
    const actual=catalog.samples[i], expected=proven.catalogPairs[i];
    // The manifest stores public PostgreSQL object identities, not opaque
    // key-shaped digest literals. Derive the same SHA-256 used by diagnostics.
    const identityDigest=createHash('sha256').update(JSON.stringify(expected.identity)).digest('hex');
    if (actual.keySha256!==identityDigest || actual.sourceSha256!==expected.sourceSha256 ||
        actual.restoredSha256!==expected.restoredSha256) fail('unproven catalog row pair');
  }
  return true;
}
export function provenSchemaWitnessSql() {
  const checks=proven.arrayConstants.map(items=>{
    const elements=items.split(', ');
    if (!elements.length || !elements.every(x=>/^'[A-Za-z0-9_:/.-]+'::character varying$/u.test(x))) fail('invalid witness literal');
    const left='(ARRAY['+items+'])::text[]';
    const right='ARRAY['+elements.map(x=>'('+x+')::text').join(', ')+']';
    return "(pg_typeof("+left+")='text[]'::regtype AND pg_typeof("+right+")='text[]'::regtype AND array_send("+left+")=array_send("+right+"))";
  });
  return "BEGIN READ ONLY;\nSET LOCAL search_path=pg_catalog;\nSELECT current_setting('server_version_num')::int BETWEEN 180000 AND 189999 AND "+checks.join(' AND ')+
    " AND (SELECT count(*)=27 AND bool_and(((a AND b) AND c) IS NOT DISTINCT FROM (a AND b AND c)) FROM (VALUES (true),(false),(null::boolean)) x(a) CROSS JOIN (VALUES (true),(false),(null::boolean)) y(b) CROSS JOIN (VALUES (true),(false),(null::boolean)) z(c));\nCOMMIT;\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , mode, project, sha, root, input] = process.argv;
  if (mode === 'flags') process.stdout.write(disabledFlags.map(flag => flag+'=false').join('\n')+'\n');
  else if (mode === 'overlay') process.stdout.write(isolatedOverlay(project));
  else if (mode === 'prove-schema-pairs') { assertProvenSchemaPairs(JSON.parse(readFileSync(project,'utf8')),JSON.parse(readFileSync(sha,'utf8'))); process.stdout.write('PROVEN_PAIRS_MATCH\n'); }
  else if (mode === 'prove-schema-witness') process.stdout.write(provenSchemaWitnessSql());
  else if (mode === 'catalog-mismatch') process.stdout.write(JSON.stringify(catalogMismatchSummary(readFileSync(project,'utf8'),readFileSync(sha,'utf8')))+'\n');
  else if (mode === 'schema-mismatch') process.stdout.write(JSON.stringify(schemaMismatchSummary(readFileSync(project,'utf8'),readFileSync(sha,'utf8')))+'\n');
  else if (mode === 'canonical-schema') process.stdout.write(canonicalSchemaDump(readFileSync(project,'utf8')));
  else if (mode === 'check') {
    assertIsolatedTopology(JSON.parse(readFileSync(input,'utf8')),{project,sha,root});
    console.log('Resolved topology verified; runtime still untested until started.');
  } else fail('unknown command');
}
