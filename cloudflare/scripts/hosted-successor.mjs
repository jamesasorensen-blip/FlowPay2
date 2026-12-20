// No target inputs. Only create and remove fresh, random synthetic resources.
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {posix} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {capture,restore,validate,reconstruct} from './successor-copy.mjs';
import {seed,file} from './successor-fixture.mjs';
import {guards} from './maintenance-guards.mjs';
const {build}=createRequire(import.meta.url)('esbuild');
const ref='9a4aefe3a6752d54fdef18331dd2f145e41485ae';
const bundle=await build({entryPoints:['cloudflare/scripts/successor-probe.mjs'],bundle:true,format:'esm',write:false,
 plugins:[{name:'pinned',setup(b){
  b.onResolve({filter:/^predecessor$/},()=>({path:'cloudflare/staging-worker.mjs',namespace:'git'}));
  b.onResolve({filter:/^\./,namespace:'git'},a=>({path:posix.join(posix.dirname(a.importer),a.path),namespace:'git'}));
  b.onLoad({filter:/.*/,namespace:'git'},a=>({contents:execFileSync('git',['show',ref+':'+a.path],{encoding:'utf8'}),loader:'js'}));
 }}]});
const {snapshot,expected}=await seed();
const account=process.env.CLOUDFLARE_ACCOUNT_ID,token=process.env.CLOUDFLARE_API_TOKEN;
assert(process.argv[2]==='--synthetic-paid-only'&&/^[a-f0-9]{32}$/.test(account)&&token);
const key=randomBytes(32).toString('hex'),prefix='fp-sim-'+randomBytes(8).toString('hex');
const dbs=[],workers=[],base='https://api.cloudflare.com/client/v4/accounts/'+account;
async function api(path,method='GET',body){
 const form=body instanceof FormData;
 const r=await fetch(base+path,{method,redirect:'error',signal:AbortSignal.timeout(45000),
  headers:{Authorization:'Bearer '+token,...(form?{}:{'Content-Type':'application/json'})},
  body:form?body:JSON.stringify(body)});
 if(method==='DELETE'&&r.ok)return;
 const v=await r.json();
 if(!r.ok||!v.success)throw Error('HTTP '+r.status+' '+(v.errors?.[0]?.code||'')+' '+(v.errors?.[0]?.message||'').slice(0,100));
 if(v.result_info?.total_count>v.result.length)throw Error('incomplete inventory');
 return v.result;
}
const list=()=>api('/d1/database?per_page=100'),scripts=()=>api('/workers/scripts');
const initial=await list(),prior=await scripts(),domain=(await api('/workers/subdomain')).subdomain;
assert(initial.length<90&&initial.reduce((s,d)=>s+d.file_size,0)<4800000000&&domain);
assert(!prior.some(w=>w.id.startsWith(prefix))&&!initial.some(d=>d.name.startsWith(prefix)));
console.log('isolated run',prefix);
async function create(role){
 const name=prefix+'-'+role,d=await api('/d1/database','POST',{name});
 assert(d.name===name&&/^[a-f0-9-]{36}$/.test(d.uuid)&&![...initial,...dbs].some(x=>x.uuid===d.uuid));
 dbs.push(d);
 let batch=[],bytes=0;
 const query=async sql=>{
   assert(dbs.includes(d)&&d.name===name);
   const results=await api('/d1/database/'+d.uuid+'/query','POST',{sql});
   assert(results.every(x=>x.success));
   return results[0].results;
 };
 const flush=async()=>{if(batch.length)await query(batch.join(';\n'));batch=[];bytes=0};
 const append=async s=>{
   const n=Buffer.byteLength(s)+2;
   if(bytes+n>88000||batch.length>=35)await flush();
   batch.push(s);bytes+=n;
 };
 return {uuid:d.uuid,read:query,append,flush};
}
async function deploy(role,db,box){
 const name=prefix+'-'+role,path='/workers/scripts/'+name;
 assert(!prior.some(w=>w.id===name)&&dbs.some(d=>d.uuid===db.uuid));
 const form=new FormData();
 const bindings=[{name:role==='old'?'BANKING_DB':'BANKING_DB_V2',type:'d1',id:db.uuid},
 {name:'MAINTENANCE_WEBHOOK_DB',type:'d1',id:box.uuid},{name:'KEY',type:'secret_text',text:key}];
 form.set('metadata',JSON.stringify({main_module:'index.mjs',compatibility_date:'2026-11-08',bindings,limits:{cpu_ms:100}}));
 form.set('index.mjs',new Blob([bundle.outputFiles[0].contents],{type:'application/javascript+module'}),'index.mjs');
 workers.push(name);
 await api(path,'PUT',form);
 await api(path+'/subdomain','POST',{enabled:true,previews_enabled:false});
 return async(op,retries=0)=>{
   for(let i=0;;i++){
    try{
     const res=await fetch('https://'+name+'.'+domain+'.workers.dev/'+op,{method:'POST',headers:{Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(20000)});
     if(!res.ok)throw Error('probe '+op+' '+res.status);
     return await res.json();
    }catch(e){if(i>=retries)throw e;await wait(1500)}
   }
 };
}
async function exclusive(dst){
 const seen=[];
 for(const w of await scripts()){
  const s=await api('/workers/scripts/'+w.id+'/settings');
  for(const b of s.bindings.filter(b=>b.type==='d1')){
    assert(b.id);
    if(b.id===dst.uuid)seen.push([w.id,b.name]);
  }
 }
 assert.deepEqual(seen,[[prefix+'-new','BANKING_DB_V2']]);
}
try{
 const src=await create('source'),dst=await create('restore'),box=await create('inbox');
 await box.read(file('maintenance-inbox.sql').replace(/--[^\n]*/g,''));
 await box.read('CREATE TABLE synthetic_signal(phase INTEGER); INSERT INTO synthetic_signal VALUES(0)');
 const baseline=await restore(snapshot,{...expected,destination:src.uuid},src);
 console.log('source verified',baseline.aggregate);
 const old=await deploy('old',src,box);
 assert.equal(await old('early',10),'early');
 const plan={...expected,uuid:src.uuid,destination:dst.uuid,schemaHash:baseline.schemaHash};
 const copy=await restore(baseline,plan,dst);
 assert.equal(copy.schemaHash,baseline.schemaHash);
 console.log('matched',Object.keys(copy.hashes).length,copy.aggregate,copy.schemaHash);
 const next=await deploy('new',dst,box);
 await exclusive(dst);
 assert.equal(await next('hold',10),503);
 assert.equal(await next('early'),'early');
 assert.deepEqual(await old('old'),['blocked','blocked','blocked']);
 assert.equal((await capture(src.read)).aggregate,copy.aggregate);
 // Resume with fresh reads after losing the restore acknowledgement.
 const resumed=await capture(dst.read);
 await validate(resumed,plan);
 assert.equal((await box.read("SELECT mode FROM maintenance_control"))[0].mode,'hold');
 await assert.rejects(restore(baseline,plan,dst),/empty/);
 console.log('pre-write recovery verified');
 const delayed=old('delay').catch(()=>null);
 let ready=false;
 for(let i=0;i<12&&!ready;i++){
   ready=(await box.read('SELECT phase FROM synthetic_signal'))[0].phase===1;
   if(!ready)await wait(300);
 }
 assert(ready);
 for(const g of guards)await dst.append(g.release);
 await dst.flush();
 assert.equal(await next('hold'),503);
 await box.read('UPDATE synthetic_signal SET phase=2 WHERE phase=1');
 assert.equal(await delayed,'blocked');
 assert.deepEqual(await old('old'),['blocked','blocked','blocked']);
 assert.equal(await next('write'),'written');
 console.log('isolated writes confirmed');
 await box.read("UPDATE maintenance_control SET mode='replay' WHERE id=1 AND mode='hold'");
 assert.equal(await old('oldtick'),'blocked');
 assert.equal(await next('lost'),'interrupted');
 assert.deepEqual(await Promise.all([next('tick'),next('b'),next('c'),next('b')]),['tick','b','c','b']);
 assert.equal(await next('tick'),'tick');
 assert.equal(await old('late'),'blocked');
 assert.equal(await next('f'),'f');
 assert.equal(await next('f'),'f');
 assert.equal((await box.read("SELECT mode FROM maintenance_control"))[0].mode,'direct');
 assert.equal((await box.read('SELECT count(*) n FROM deliveries WHERE applied IS NULL'))[0].n,0);
 assert.equal((await dst.read('SELECT generation FROM plaid_sync_jobs'))[0].generation,5);
 assert.equal((await dst.read('SELECT count(*) n FROM plaid_webhook_receipts'))[0].n,4);
 assert.equal((await dst.read('SELECT revision FROM fp_residual_workspace'))[0].revision,164);
 assert.equal((await dst.read("SELECT json_extract(value,'$.value') v FROM fp_core_record WHERE kind='budgetField' AND id='balance'"))[0].v,322.45);
 assert.equal((await dst.read('SELECT available_balance FROM bank_accounts'))[0].available_balance,987.65);
 assert.equal((await capture(src.read)).aggregate,copy.aggregate);
 // Simulate re-entering maintenance after a lost write response.
 for(const g of guards)await dst.append(g.install);
 await dst.flush();
 const ahead=await capture(dst.read);
 await assert.rejects(validate(ahead,plan),/unapproved/);
 await assert.rejects(restore(baseline,plan,dst),/empty/);
 const {core,recovered}=await reconstruct(ahead,{workspace:'private-banking',owner:plan.owner});
 assert.equal(core.revision,164);
 const budget=JSON.parse(recovered.records['flowpay_guest_v2:budget']);
 assert.equal(budget.balance,322.45);
 assert.equal(budget.finance.history.length,58);
 assert.equal(ahead.rows.plaid_webhook_receipts.length,4);
 assert.equal(ahead.rows.plaid_sync_jobs[0].generation,5);
 console.log('forward recovery, held source and replay verified');
}finally{
 for(const n of workers)try{await api('/workers/scripts/'+n,'DELETE')}catch{console.log('check worker',n)}
 for(const d of dbs)try{if((await api('/d1/database/'+d.uuid)).name===d.name)await api('/d1/database/'+d.uuid,'DELETE')}catch{console.log('check db',d.name)}
 for(let i=0;i<8;i++){
   await wait(1200);
   const a=await list(),b=await scripts();
   if(!a.some(x=>x.name.startsWith(prefix))&&!b.some(x=>x.id.startsWith(prefix))){
     assert.deepEqual(a.map(x=>x.uuid).sort(),initial.map(x=>x.uuid).sort());
     assert.deepEqual(b.map(x=>x.id).sort(),prior.map(x=>x.id).sort());
     console.log('cleanup verified');break;
   }
   if(i===7)throw Error('cleanup unresolved');
 }
}
