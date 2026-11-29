// Read-only HTTP checks against a locally built release container.
import assert from 'node:assert/strict';
const base=new URL(process.argv[2]||'http://127.0.0.1:10000');
if(!['127.0.0.1','localhost','[::1]'].includes(base.hostname))throw new Error('Use a local container URL.');
async function request(path){return fetch(new URL(path,base),{redirect:'manual',signal:AbortSignal.timeout(5000)})}
const health=await request('/healthz');assert.equal(health.status,200,'frontend health');assert.match(health.headers.get('cache-control'),/no-store/);assert.deepEqual(await health.json(),{status:'ok'});
const root=await request('/');assert.equal(root.status,200,'dashboard');assert.match(await root.text(),/FlowPay/);
for(const name of ['flowpay-mfa.mjs','flowpay-mfa-ui.mjs']){const r=await request('/mfa/'+name);assert.equal(r.status,200,name);assert.match(r.headers.get('content-type'),/javascript/);assert.match(r.headers.get('cache-control'),/no-store/);assert.ok((await r.text()).length>100,name)}
const manifestResponse=await request('/manifest.webmanifest');assert.equal(manifestResponse.status,200);const manifest=await manifestResponse.json();
for(const icon of manifest.icons){const r=await request(icon.src);assert.equal(r.status,200,icon.src);const data=new Uint8Array(await r.arrayBuffer());assert.deepEqual([...data.slice(0,8)],[137,80,78,71,13,10,26,10],icon.src+' PNG signature')}
for(const path of ['/server.js','/package.json','/.env','/cloudflare/staging-worker.mjs'])assert.equal((await request(path)).status,404,path+' must stay private');
console.log('PASS: dashboard, MFA modules, manifest and icons available; private files blocked.');
