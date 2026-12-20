import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runCutover} from './production-cutover-runner.mjs';
import {financeActive,applyCorrection,readHistory} from '../local-record-storage/finance.mjs';
import {readCoreWorkspace} from '../local-record-storage/core-workspace.mjs';
import {verifyHistory} from '../local-record-storage/migration.mjs';

import model from '../../scripts/private-banking-model.js';

const sha=x=>createHash('sha256').update(x).digest('hex');
const plan=Function(readFileSync(new URL('../../scripts/guest-money-planning.txt',import.meta.url),'utf8')+';return guestMoneyPlanning')();
const date='2026-03-08',stamp='2026-03-08T08:00:00Z',key=model.budgetKey;
const ddl='CREATE TABLE user_data(user_id TEXT PRIMARY KEY,data_json TEXT,revision INTEGER)';
const schema=new DatabaseSync(':memory:');
schema.exec(ddl+';CREATE TABLE cached(id TEXT PRIMARY KEY,available_balance REAL);');
schema.exec(readFileSync(new URL('../migrations/0005_private_record_storage.sql',import.meta.url),'utf8'));
const definitions=schema.prepare("SELECT name,type,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid").all();
schema.close();

export function fixture(index,count,bytes){
  const owner='11111111-1111-4111-8111-'+String(index).padStart(12,'0');
  const moneyPlanning=plan.sample(date,(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10));
  moneyPlanning.reserves[0].approved=true;
  moneyPlanning.reserves.push({id:'spent',kind:'goal',sourceId:moneyPlanning.goals[0].id,name:'Booked',date,amount:5400,approved:true,expenseId:'tx1'});
  const service={id:'service',assetId:moneyPlanning.assets[0].id,name:'Oil',provider:'Fixture',date,usage:10,location:'',items:'',warranty:'',experience:'',notes:'',receipt:'',taskId:'',parts:3000,labor:2200,fees:200,status:'verified'};
  moneyPlanning.services.push(service);
  moneyPlanning.quotes.push({...service,id:'quote',cost:6200,status:'quote'});
  moneyPlanning.scenarios.push({id:'scenario',name:'Plan',from:date,to:'2026-03-31',allocations:{bills:11000}});
  assert(plan.validate(moneyPlanning));
  const history=Array.from({length:count},(_,i)=>({id:'event'+i,v:1,time:new Date(Date.parse(stamp)+i*1000).toISOString(),op:i%4===3?'undo':'change',
    ...(i%4===3?{target:'event'+(i-1)}:{}),effects:[{id:'s:tx1',kind:'override',revision:i+1,before:{cents:-i},after:i%4===2?null:{cents:i}}]}));
  const b={balance:321.45,bankBalanceMode:'manual',manualBalanceObservations:[{amount:321.45,at:stamp}],moneyPlanning,
    bills:[{id:'b',amount:41.29,dueDate:date}],paychecks:[{id:'p',amount:1850,date}],
    finance:{entries:[['s:tx1',{type:'expense'}]],rules:[{id:'rule',type:'expense'}],history},
    manualTransactions:[],statementTransactions:[{id:'tx1',date,signedCents:-5400,description:"O'Brien ? ; \\ \" \u20ac \ud83d\ude00 \u65e5\u672c".repeat(index===4?6000:12)}]};
  const pack=()=>JSON.stringify({records:{[key]:JSON.stringify(b)}});
  if(bytes){
    for(let i=2;Buffer.byteLength(pack())+200<bytes;i++){
      const row={id:'tx'+i,date,signedCents:i%2?-i:i,description:''};
      b.statementTransactions.push(row);
      row.description='x'.repeat(Math.min(82000,bytes-Buffer.byteLength(pack())));
    }
  }
  return {owner,source:pack(),revision:40+index,b,history};
}

const tables=definitions.filter(x=>x.type==='table');
async function setup(db,triggers=true){
  for(const row of definitions)if((row.type!=='trigger')||triggers)await db.prepare(row.sql).run();
}
async function seed(db,f){
  await db.prepare('INSERT INTO cached VALUES(?,?)').bind(f.owner,987.65).run();
  await db.prepare('INSERT INTO user_data VALUES(?,?,?)').bind(f.owner,'',f.revision).run();
  for(const part of f.source.match(/.{1,15000}/gu))await db.prepare('UPDATE user_data SET data_json=data_json||? WHERE user_id=?').bind(part,f.owner).run();
}
async function restore(src,dst,owner){
  await setup(dst,false);
  for(const {name} of tables){
    const col=name==='user_data'?'user_id':name==='cached'?'id':'owner';
    const select='SELECT * FROM '+name+' WHERE '+col+'=?';
    const rows=(await src.prepare(select).bind(owner).all()).results;
    for(const row of rows){
      if(name==='user_data'){
        await dst.prepare('INSERT INTO user_data VALUES(?,?,?)').bind(owner,'',row.revision).run();
        for(const part of row.data_json.match(/.{1,15000}/gu))await dst.prepare('UPDATE user_data SET data_json=data_json||? WHERE user_id=?').bind(part,owner).run();
      }else{
        const query='INSERT INTO '+name+' VALUES('+Object.keys(row).map(()=>'?').join(',')+')';
        await dst.prepare(query).bind(...Object.values(row)).run();
      }
    }
    const actual=(await dst.prepare(select).bind(owner).all()).results;
    assert.deepEqual(actual.map(JSON.stringify).sort(),rows.map(JSON.stringify).sort());
  }
  for(const row of definitions)if(row.type==='trigger')await dst.prepare(row.sql).run();
}

export async function exercise(source,target,log){
  const dir=mkdtempSync(join(tmpdir(),'flowpay-sim-'));
  const {db,name}=source;
  const config=join(dir,'synthetic.toml'),path=join(dir,'synthetic.sql'),output=join(dir,'snapshot.json');
  writeFileSync(config,'database_name="'+name+'"');
  try{
    await setup(db);
    for(const [index,n,size] of [[1,3,0],[2,58,511923],[4,0,0],[3,2001,850000]]){
      const f=fixture(index,n,size),id={workspace:'private-banking',owner:f.owner};
      const dump=ddl+";INSERT INTO user_data VALUES('"+f.owner+"','"+f.source.replaceAll("'","''")+"',"+f.revision+");";
      writeFileSync(path,dump);
      const run=async(phase,...extra)=>{
        process.exitCode=0;
        await runCutover(['--config',config,'--database',name,'--confirm-database',name,'--owner',f.owner,'--confirm-owner',f.owner,
          '--environment','synthetic','--local','--allow-synthetic','--schema','0005','--source-revision',String(f.revision),
          '--backup-sql',path,'--backup-sha256',sha(dump),'--phase',phase,...(phase==='preflight'?['--dry-run']:['--execute']),...extra],source);
        const code=process.exitCode;process.exitCode=0;return code;
      };
      const inactive=async()=>{
        assert.equal(await financeActive(db,id),false);
        const row=await db.prepare('SELECT data_json FROM user_data WHERE user_id=?').bind(f.owner).first();
        assert.equal(sha(row.data_json),sha(f.source));
      };
      log('fixture',{index,bytes:Buffer.byteLength(f.source),events:n});
      await seed(db,f);
      if(index===4){
        await assert.rejects(run('cutover'),/individual core record too large/);
        await inactive();
        assert.equal(await db.prepare('SELECT active FROM fp_record_workspace WHERE owner=?').bind(f.owner).first(),null);
        log('oversize-rejected');continue;
      }
      assert.equal(await run('preflight'),0);
      if(index===1){
        const change=()=>db.prepare('UPDATE user_data SET revision=revision+1 WHERE user_id=?').bind(f.owner).run();
        source.fault={when:'before',match:/INSERT INTO fp_legacy_fence/,action:change};
        await assert.rejects(run('cutover'),/Legacy source changed/);
        await inactive();
        await assert.rejects(run('cutover'),/revision differs/);
        await db.prepare('UPDATE user_data SET revision=? WHERE user_id=?').bind(f.revision,f.owner).run();
        log('source-race-rejected');
        source.fault={when:'before',match:/INSERT INTO fp_legacy_fence/,action:()=>{throw Error('publication interrupted')}};
        await assert.rejects(run('cutover'),/publication interrupted/);
        await inactive();
        log('publication-interruption');
      }
      if(index===2){
        assert.equal(await run('cutover','--stop-after','1'),2);
        await inactive();
        assert.equal(await run('cutover','--stop-core','1'),2);
        await inactive();
        const row=await db.prepare("SELECT kind,id,value FROM fp_core_record WHERE owner=? AND length(value)<500 LIMIT 1").bind(f.owner).first();
        const modify=value=>db.prepare('UPDATE fp_core_record SET value=? WHERE owner=? AND kind=? AND id=?').bind(value,f.owner,row.kind,row.id).run();
        await modify('{"id":"damaged"}');
        await assert.rejects(run('cutover'),/Financial|Invalid|Unexpected|TypeError/);
        await inactive();await modify(row.value);
        const last=await db.prepare('SELECT * FROM fp_finance_event WHERE owner=? AND sequence=?').bind(f.owner,n).first();
        await db.prepare('DELETE FROM fp_finance_event WHERE owner=? AND sequence=?').bind(f.owner,n).run();
        await assert.rejects(run('cutover'),/History migration count changed/);
        await inactive();
        await db.prepare('INSERT INTO fp_finance_event VALUES (?,?,?,?,?)').bind(...Object.values(last)).run();
        log('partial-core-and-history-rejected');
        source.fault={when:'after',match:/INSERT INTO fp_legacy_fence/,action:()=>{throw Error('lost publication response')}};
        await assert.rejects(run('cutover'),/lost publication response/);
        assert(await financeActive(db,id));
        log('lost-publication-committed');
      }
      assert.equal(await run('cutover'),0);
      if(index===2){
        assert.equal(await run('rollback'),0);await inactive();
        assert.equal(await run('cutover'),0);
        log('rollback-and-retry');
      }
      assert.equal(await run('verify'),0);
      assert(await financeActive(db,id));
      const rejectLegacy=d=>assert.rejects(d.prepare("UPDATE user_data SET revision=revision+1 WHERE user_id=?").bind(f.owner).run(),/FP_LEGACY_FROZEN/);
      await rejectLegacy(db);
      const current=await readCoreWorkspace(db,id),landed=JSON.parse(current.data.records[key]);
      const cached=await db.prepare('SELECT * FROM cached WHERE id=?').bind(f.owner).first();
      const accounts=[{...cached,type:'depository',currency:'USD'}];
      assert.equal(model.availableFunds(landed,new Map(),accounts),321.45);
      assert.equal(model.availableFunds({...landed,bankBalanceMode:'bank'},new Map(),accounts),987.65);
      assert.deepEqual(landed.moneyPlanning,f.b.moneyPlanning);
      assert.equal(plan.reserve(landed,date),10000);
      const total=b=>b.statementTransactions.reduce((sum,t)=>sum+t.signedCents,0);
      assert.equal(total(landed),total(f.b));
      assert.deepEqual(landed.manualBalanceObservations,f.b.manualBalanceObservations);
      assert.equal(await verifyHistory(db,id,f.history),n);
      log('equivalence',{index,n,pages:Math.ceil(n/50),signedTotal:total(landed),reserve:plan.reserve(landed,date)});
      if(index!==2){
        const request={id:'change-test',changes:[{kind:'override',id:'s:tx1',revision:1,value:{type:'shared'}}],
          event:{v:1,id:'change-test',op:'change',time:'2026-03-10T08:00:00Z'}};
        source.fault={when:'after',match:/INSERT INTO fp_finance_request/,action:()=>{throw Error('lost correction response')}};
        await assert.rejects(applyCorrection(db,id,request),/lost correction response/);
        const receipt=await applyCorrection(db,id,request);
        assert.deepEqual(await applyCorrection(db,id,request),receipt);
        await assert.rejects(applyCorrection(db,id,{...request,changes:[{...request.changes[0],value:null}]}),/already used/);
        await assert.rejects(run('rollback'),/Recovery review/);
        assert.equal((await readHistory(db,id)).events[0].id,'change-test');
        assert.equal((await db.prepare('SELECT count(*) AS n FROM fp_finance_event WHERE owner=?').bind(f.owner).first()).n,n+1);
        assert(await financeActive(db,id));
        log('dedup-and-postwrite-rollback-refusal',{index});
      }
      if(index===1){
        assert.equal(await run('recover','--recovery-output-json',output),0);
        const recovered=JSON.parse(JSON.parse(readFileSync(output,'utf8')).records[key]);
        assert.equal(recovered.finance.entries[0][1].type,'shared');
        assert.equal(recovered.finance.history.length,4);
        await restore(db,target.db,f.owner);
        assert(await financeActive(target.db,id));
        await rejectLegacy(target.db);
        assert.deepEqual((await readCoreWorkspace(target.db,id)).data,current.data);
        assert.equal((await readHistory(target.db,id)).events[0].id,'change-test');
        log('forward-export-and-restore',{tables:tables.length});
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
}
