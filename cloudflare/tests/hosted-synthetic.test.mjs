import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {cutoverDb,syntheticTransport} from '../scripts/cutover-db.mjs';
import {exercise} from '../scripts/synthetic-lifecycle.mjs';

test('hosted synthetic adapter rejects non-rehearsal names, production IDs and missing guards',()=>{
  const account='a'.repeat(32),name='fp-sim-0000000000000000-source';
  const hooks={before(){},after(){}};
  for(const [target,checks] of [
    [{name:'unknown',uuid:'00000000-0000-4000-8000-000000000000'},hooks],
    [{name,uuid:'2541d171-bfaf-4094-b7d0-13490a778b5c'},hooks],
    [{name,uuid:'00000000-0000-4000-8000-000000000000'},{}]
  ])assert.throws(()=>syntheticTransport(account,target,'dummy',checks),/invalid/);
});

test('rehearsal driver completes locally with two isolated databases and deterministic faults',async t=>{
  const stages=[];
  function fixture(role){
    const sqlite=new DatabaseSync(':memory:');
    t.after(()=>sqlite.close());
    const target={name:'fp-sim-0000000000000000-'+role};
    target.db=cutoverDb(async text=>{
      const fault=target.fault?.match.test(text)?target.fault:null;
      if(fault){
        delete target.fault;
        if(fault.when==='before')await fault.action();
      }
      const statement=sqlite.prepare(text);
      const result=statement.columns().length?{results:statement.all()}:{meta:statement.run()};
      if(fault?.when==='after')await fault.action();
      return result;
    });
    return target;
  }
  const src=fixture('source');
  await exercise(src,fixture('restore'),(step,data)=>stages.push({step,data}));
  assert.deepEqual(stages.filter(x=>x.step==='equivalence').map(x=>x.data.n),[3,58,2001]);
  for(const step of ['forward-export-and-restore','oversize-rejected','source-race-rejected',
    'publication-interruption','partial-core-and-history-rejected','rollback-and-retry','lost-publication-committed'])
    assert(stages.some(x=>x.step===step));
  assert(src.db.metrics.maxStatementBytes<=90000);
});

test('cleanup confirms empty and null DELETE responses and waits for consistent inventory',async t=>{
  const argv=process.argv,env=process.env;
  t.after(()=>{process.argv=argv;process.env=env;});
  process.argv=['node','fixture','--confirmed-workers-free-synthetic-only','--cleanup-check'];
  process.env={...env,CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_API_TOKEN:'fixture'};
  const live=new Map();
  let issued=0,removed=0,lag=false,checks=0;
  const ok=result=>Response.json({success:true,result});
  t.mock.method(globalThis,'fetch',async (url,request)=>{
    const path=new URL(url).pathname;
    if(path.endsWith('/graphql'))return Response.json({data:{viewer:{accounts:[{d1AnalyticsAdaptiveGroups:[{sum:{rowsRead:0,rowsWritten:0}}]}]}}});
    if(!path.includes('/d1/database'))return ok([]);
    if(path.endsWith('/database')){
      if(request.method==='GET'){
        const total_count=live.size+Number(lag);
        lag=false;
        return Response.json({success:true,result:[...live.values()],result_info:{total_count}});
      }
      assert.equal(request.method,'POST');
      const uuid='00000000-0000-4000-8000-00000000000'+(++issued);
      live.set(uuid,{uuid,name:JSON.parse(request.body).name,file_size:0});
      return ok(live.get(uuid));
    }
    const id=path.split('/').at(-1);
    if(request.method==='GET'){
      if(live.has(id))return ok(live.get(id));
      checks++;
      return new Response('',{status:404});
    }
    assert.equal(request.method,'DELETE');
    assert(live.delete(id));
    lag=true;
    return ++removed===1?ok(null):new Response(null,{status:204});
  });
  await import('../scripts/hosted-synthetic.mjs');
  assert.equal(issued,2);
  assert.equal(removed,2);
  assert.equal(checks,4);
  assert.equal(live.size,0);
});
