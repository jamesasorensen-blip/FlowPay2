// This driver accepts no owner data or target IDs. Each run creates fresh databases.
import {randomBytes,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {exercise} from './synthetic-lifecycle.mjs';
import {syntheticTransport} from './cutover-db.mjs';

const token=process.env.CLOUDFLARE_API_TOKEN,account=process.env.CLOUDFLARE_ACCOUNT_ID;
if(!/^[a-f0-9]{32}$/.test(account)||!token||process.argv[2]!=='--confirmed-workers-free-synthetic-only')
  throw Error('Requires confirmed Free plan, isolated scope and Cloudflare access');
const prefix='fp-sim-'+randomBytes(8).toString('hex');
const created=[],stats={api:0,queries:0,reads:0,writes:0,maxSQL:0,maxRequest:0,peakBytes:0};
const log=(step,data={})=>console.log(JSON.stringify({step,...data}));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const guard=(ok,label)=>{if(!ok)throw Error(label)};
let next=0;
async function pace(){
  await delay(Math.max(0,next-Date.now()));
  next=Date.now()+290;
  stats.api++;
}
async function api(path,method='GET',data){
  await pace();
  const base='https://api.cloudflare.com/client/v4';
  const r=await fetch(base+(path==='/graphql'?'':'/accounts/'+account)+path,{
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},method,
    body:data?JSON.stringify(data):undefined,redirect:'error',signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw Object.assign(Error('Control API HTTP '+r.status),{status:r.status});
  if(method==='DELETE'){
    const raw=await r.text();
    if(raw.trim())guard(JSON.parse(raw).success,'Delete rejected');
    log('delete-response',{status:r.status,bytes:Buffer.byteLength(raw)});
    return;
  }
  const body=await r.json();
  if(path==='/graphql')return body.data;
  guard(body.success,'Control API error');
  if(Array.isArray(body.result)&&body.result_info?.total_count>body.result.length)throw Error('Incomplete inventory');
  return body.result;
}
async function usage(){
  const day=new Date().toISOString().slice(0,10);
  const data=await api('/graphql','POST',{variables:{id:account},query:'query($id:String!){viewer{accounts(filter:{accountTag:$id}){d1AnalyticsAdaptiveGroups(limit:1,filter:{date:"'+day+'"}){sum{rowsRead rowsWritten}}}}}'});
  const totals=data.viewer.accounts[0].d1AnalyticsAdaptiveGroups[0].sum;
  log('daily',{day,...totals});return totals;
}
const list=()=>api('/d1/database?per_page=100');
async function inventory(){
  const db=await list(),scripts=await api('/workers/scripts'),kv=await api('/storage/kv/namespaces'),queues=await api('/queues');
  const sets=[db.map(x=>[x.uuid,x.name]),scripts.map(x=>[x.id,x.modified_on,x.etag]),kv.map(x=>x.id),queues.map(x=>x.queue_id)];
  const summary={counts:sets.map(x=>x.length),digest:hash(sets.map(x=>x.sort())),bytes:db.reduce((s,x)=>s+x.file_size,0)};
  log('inventory',summary);return {db,...summary};
}
const initial=await inventory();
const totals=await usage();
guard(initial.db.length<=8&&initial.bytes+64000000<5000000000&&totals.rowsRead<4000000&&totals.rowsWritten<65000,'Free headroom unavailable');
const old=new Set(initial.db.map(x=>x.uuid));
const fresh=d=>!old.has(d.uuid)&&d.uuid!=='2541d171-bfaf-4094-b7d0-13490a778b5c'&&
  [prefix+'-source',prefix+'-restore'].includes(d.name)&&created.includes(d);
async function verify(d){
  guard(fresh(d),'Not created in this run');
  const live=await api('/d1/database/'+d.uuid);
  guard(live.uuid===d.uuid&&live.name===d.name&&live.file_size<32000000,'Target mismatch or capacity limit');
  d.bytes=live.file_size;
  stats.peakBytes=Math.max(stats.peakBytes,created.reduce((s,x)=>s+(x.bytes||0),0));
}
async function create(role){
  const name=prefix+'-'+role;
  const current=await list();
  guard(!current.some(x=>x.name===name)&&current.length===initial.db.length+created.length&&current.length<10,'Unexpected database inventory');
  const result=await api('/d1/database','POST',{name});
  guard(result.name===name&&/^[a-f0-9-]{36}$/.test(result.uuid)&&!current.some(x=>x.uuid===result.uuid),'Create identity mismatch');
  const d={name,uuid:result.uuid};
  created.push(d);log('created',d);
  await verify(d);
  const inject=async(when,text)=>{
    if(d.fault?.when===when&&d.fault.match.test(text)){
      const fault=d.fault;delete d.fault;await fault.action();
    }
  };
  d.db=syntheticTransport(account,d,token,{
    async before(text){
      await inject('before',text);
      guard(fresh(d)&&stats.api<8000&&stats.reads<900000&&stats.writes<30000,'Safety budget reached');
      if(!/^\s*SELECT\b/i.test(text))await verify(d);
      await pace();stats.queries++;
      stats.maxSQL=Math.max(stats.maxSQL,Buffer.byteLength(text+';\n'));
      stats.maxRequest=Math.max(stats.maxRequest,Buffer.byteLength(JSON.stringify({sql:text})));
      if(stats.queries%100===0)log('progress',stats);
    },
    async after(text,result){
      guard(Number.isFinite(result.meta?.rows_read)&&Number.isFinite(result.meta?.rows_written),'Missing usage metrics');
      stats.reads+=result.meta.rows_read;stats.writes+=result.meta.rows_written;
      await inject('after',text);
    }
  });
  return d;
}
// A successful DELETE can return a null result. The list and count can
// converge at different times. Resolve uncertainty using reads only.
async function removeCreated(d){
  await verify(d);
  const path='/d1/database/'+d.uuid;
  try{await api(path,'DELETE');}catch(e){log('delete-unconfirmed',{status:e.status});}
  for(let attempt=0;attempt<8;attempt++){
    await delay(Math.min(5000,500*2**attempt));
    let absent=false;
    try{await api(path);}catch(e){if(e.status!==404)throw e;absent=true;}
    if(!absent)continue;
    try{
      const rows=await list();
      if(rows.every(x=>x.uuid!==d.uuid&&x.name!==d.name)){
        log('removed',{name:d.name,status:404,attempt:attempt+1});
        return;
      }
    }catch(e){if(e.message!=='Incomplete inventory')throw e;}
  }
  throw Error('Removal not confirmed');
}

try{
  const src=await create('source'),dst=await create('restore');
  const cleanupOnly=process.argv[3]==='--cleanup-check';
  if(!cleanupOnly)await exercise(src,dst,log);
  await verify(src);await verify(dst);
  log(cleanupOnly?'empty-pair-verified':'lifecycle-pass',stats);
}catch(e){
  log('failure',{type:e.name,status:typeof e.cause==='number'?e.cause:undefined,
    reason:/^(D1 |Control API|Missing usage|Target mismatch|Safety budget|Legacy source|History |Financial |Source archive|Synthetic |Configuration |Not created)/.test(e.message)?e.message.slice(0,90):'check failed',
    frames:(e.stack||'').split('\n').filter(x=>x.trim().startsWith('at ')).slice(0,6).map(x=>x.split('/').at(-1)),...stats});
  process.exitCode=1;
}finally{
  for(const d of created){
    try{
      await removeCreated(d);
    }catch{process.exitCode=1;log('cleanup-required',{name:d.name});}
  }
  const final=await inventory();
  guard(initial.digest===final.digest,'Inventory mismatch');
  await usage();log('cleanup-verified',stats);
}
