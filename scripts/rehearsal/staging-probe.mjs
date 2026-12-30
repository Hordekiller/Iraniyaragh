// Runs only inside the isolated network, using the real API runtime image.
// Never follows a redirect, never resolves the public domain via DNS, never
// calls OTP or payment. All assertion failures omit bodies/credentials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { checkScanner } from './clamav-probe.mjs';
import https from 'node:https';
import tls from 'node:tls';
import { readFileSync } from 'node:fs';
import { generate } from 'otplib';
const host='iraniyaragh.com';
const ca=readFileSync('/rehearsal/ca.pem');
function request(path,{method='GET',body,bearer}={}) {
  assert(path.startsWith('/') && !path.startsWith('//'));
  return new Promise((resolve,reject)=>{
    const data=body===undefined?undefined:JSON.stringify(body);
    const req=https.request({hostname:'web',port:443,servername:host,ca,rejectUnauthorized:true,
      checkServerIdentity:(_name,cert)=>tls.checkServerIdentity(host,cert),
      path,method,headers:{Host:host,Origin:'https://'+host,...(data?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data)}:{}),
        ...(bearer?{Authorization:'Bearer '+bearer}:{})},timeout:15000},res=>{
      let text='';
      res.setEncoding('utf8');
      res.on('data',chunk=>{text+=chunk;if(text.length>4_000_000)req.destroy(new Error('response limit'));});
      res.on('end',()=>resolve({status:res.statusCode,text,headers:res.headers}));
    });
    req.on('timeout',()=>req.destroy(new Error('internal probe timeout')));
    req.on('error',reject);req.end(data);
  });
}
async function status(path,expected,options) {
  const r=await request(path,options);
  assert.equal(r.status,expected,'unexpected status at '+path);
  return r;
}
let stage='isolated ClamD INSTREAM';
try {
  const { scanClamd } = createRequire(import.meta.url)('./dist/src/modules/media/malware-scanner.port.js');
  await checkScanner(scanClamd);
  console.log('Isolated ClamD INSTREAM passed clean, EICAR and clean controls.');
  stage='TLS and Nginx';
  assert.equal((await status('/nginx-health',200)).text.trim(),'ok');
  stage='API readiness';
  assert.equal(JSON.parse((await status('/api/v1/health/ready',200)).text).status,'ready');
  stage='storefront/demo PDP/robots';
  await status('/',200);
  await status('/products/demo-screwdriver-12v',200);
  assert.match((await status('/robots.txt',200)).text,/Disallow:\s*\//u);
  stage='admin shell and unauthorized route';
  await status('/admin/login/staff',200);
  await status('/api/v1/orders/admin',401);
  stage='real staff password challenge';
  const challenge=JSON.parse((await status('/api/v1/auth/staff/password',200,{method:'POST',
    body:{identifier:process.env.E2E_STAFF_EMAIL,password:process.env.E2E_STAFF_PASSWORD}})).text);
  assert.equal(challenge.data?.next,'TOTP');assert.equal(typeof challenge.data?.challengeToken,'string');
  if (Date.now()%30000>26000) await new Promise(resolve=>setTimeout(resolve,30000-Date.now()%30000+500));
  stage='real staff TOTP and secure cookie';
  const result=await status('/api/v1/auth/staff/totp/verify',200,{method:'POST',
    body:{challengeToken:challenge.data.challengeToken,code:await generate({secret:process.env.E2E_STAFF_TOTP_SECRET})}});
  const signed=JSON.parse(result.text);
  assert.equal(typeof signed.data?.accessToken,'string');
  assert.match((result.headers['set-cookie']??[]).join(';'),/__Host-iranyaragh_staff_refresh=/u);
  stage='authorized staff order read';
  const orders=JSON.parse((await status('/api/v1/orders/admin',200,{bearer:signed.data.accessToken})).text);
  assert.equal(orders.data?.meta?.total,0);
  console.log('Internal TLS, site/demo PDP, admin shell, real staff password/TOTP and protected order read passed; no customer OTP/payment exercised.');
} catch {
  console.error('Internal probe failed at '+stage+'; no authentication response or credential logged.');
  process.exitCode=1;
}
