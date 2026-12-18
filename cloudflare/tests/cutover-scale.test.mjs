import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {sql} from '../local-record-storage/wrangler-d1.mjs';
import {remoteTransport,sqliteTransport} from '../scripts/cutover-db.mjs';
import {verifyHistory} from '../local-record-storage/migration.mjs';

const owner='11111111-1111-4111-8111-111111111111';
const identity={owner,workspace:'private-banking'};
const sha=x=>createHash('sha256').update(x).digest('hex');
const history=n=>Array.from({length:n},(_,i)=>({
  id:'e'+i,op:i%4===3?'undo':'change',target:i%4===3?'e'+(i-1):undefined,
  time:new Date(1750000000000+1000*Math.floor(i/2)).toISOString(),
  effects:[{id:'r'+i,revision:i+1,before:{cents:-i},after:i%3?{cents:i}:null}]
}));

function fixture(t,n,{large=false,oversize=false}={}){
  const dir=mkdtempSync(join(tmpdir(),'fp-scale-'));
  const file=join(dir,'db.sqlite'),backup=join(dir,'synthetic.sql'),config=join(dir,'local.toml');
  const db=new DatabaseSync(file);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  db.exec('CREATE TABLE user_data(user_id TEXT PRIMARY KEY,data_json TEXT,revision INTEGER)');
  db.exec(readFileSync(new URL('../migrations/0005_private_record_storage.sql',import.meta.url),'utf8'));
  const events=history(n);
  const entries=Array.from({length:large?201:1},(_,i)=>['s:'+i,{type:'expense',cents:-i}]);
  const rows=Array.from({length:large?1800:1},(_,i)=>({id:'t'+i,signedCents:i%2?i:-i,
    description:"O'Brien ? \u20ac \ud83d\ude00 ".repeat(oversize?7000:16),date:'2026-03-08'}));
  const source=JSON.stringify({records:{'flowpay_guest_v2:budget':JSON.stringify({
    balance:-23.15,statementTransactions:rows,finance:{entries,history:events,rules:[]}
  })}});
  db.prepare('INSERT INTO user_data VALUES(?,?,?)').run(owner,source,159);
  const dump="CREATE TABLE user_data(user_id TEXT,data_json TEXT,revision INTEGER); INSERT INTO user_data VALUES('"+
    owner+"','"+source.replaceAll("'","''")+"',159);";
  writeFileSync(backup,dump);
  writeFileSync(config,'database_name="isolated"');
  function run(phase,...args){
    const result=spawnSync(process.execPath,['cloudflare/scripts/production-cutover-runner.mjs',
      '--config',config,'--database','isolated','--confirm-database','isolated','--owner',owner,
      '--confirm-owner',owner,'--environment','synthetic','--schema','0005','--source-revision','159',
      '--backup-sql',backup,'--backup-sha256',sha(dump),'--local','--allow-synthetic','--sqlite',file,
      '--phase',phase,...args],{encoding:'utf8'});
    const report=JSON.parse(result.stdout.trim());
    return {...report,code:result.status};
  }
  return {db,dir,run,events,source,count:table=>db.prepare('SELECT count(*) n FROM '+table).get().n};
}

for(const n of [0,49,50,51,58,100,1000,1251])test('runner verifies full ordered event stream '+n,t=>{
  const f=fixture(t,n,{large:n===58});
  if(n===58){
    assert.ok(Buffer.byteLength(f.source)>512000);
    const dry=f.run('preflight','--dry-run');
    assert.equal(dry.code,0,JSON.stringify(dry));
    assert.equal(f.count('fp_record_workspace'),0);
    const partial=f.run('cutover','--execute','--stop-core','2');
    assert.equal(partial.code,2,JSON.stringify(partial));
    assert.ok(f.count('fp_core_record')>0);
    assert.equal(f.count('fp_legacy_fence'),0);
  }
  const result=f.run('cutover','--execute');
  assert.equal(result.code,0,JSON.stringify(result));
  assert.equal(result.historyCount,n);
  assert.ok(result.maxStatementBytes<=90000);
  assert.equal(f.count('fp_legacy_fence'),1);
  if(n===58){
    t.diagnostic(JSON.stringify({sourceBytes:Buffer.byteLength(f.source),...result}));
    assert.equal(result.overrideCount,201);
    assert.equal(f.run('cutover','--execute').code,0);
    assert.equal(f.run('verify').code,0);
    f.db.exec("UPDATE fp_finance_event SET payload=json_set(payload,'$.effects[0].revision',-9) WHERE sequence=58");
    assert.equal(f.run('verify').code,1);
  }
});

test('unsupported individual rows fail without any staging writes',t=>{
  const f=fixture(t,0,{oversize:true});
  assert.equal(f.run('cutover','--execute').code,1);
  assert.equal(f.count('fp_record_workspace'),0);
  assert.equal(f.count('fp_legacy_fence'),0);
});

test('history rejects sequence gaps, changed identity, duplicates, truncated and reordered payloads',async t=>{
  const f=fixture(t,51);
  assert.equal(f.run('cutover','--execute').code,0);
  for(const change of [
    'DELETE FROM fp_finance_event WHERE sequence=51',
    'UPDATE fp_finance_event SET sequence=52 WHERE sequence=51',
    "UPDATE fp_finance_event SET id='other' WHERE sequence=51",
    "UPDATE fp_finance_event SET payload=(SELECT payload FROM fp_finance_event WHERE sequence=50) WHERE sequence=51",
    "UPDATE fp_finance_event SET payload=json_set(payload,'$.target','other') WHERE sequence=48"
  ]){
    f.db.exec('BEGIN;'+change);
    await assert.rejects(verifyHistory(sqliteTransport(f.db),identity,f.events));
    f.db.exec('ROLLBACK');
  }
});

test('UTF-8 escaped statement, parameter and staging limits',async()=>{
  const value="'\u20ac".repeat(17997)+"xxxx";
  assert.equal(Buffer.byteLength(sql('SELECT ?', [value])+';\n'),90000);
  assert.throws(()=>sql('SELECT ?',[value+'x']),/limit/);
  assert.throws(()=>sql('SELECT ?',[]));
  assert.doesNotThrow(()=>sql(Array(100).fill('?').join(','),Array(100).fill(1)));
  assert.throws(()=>sql(Array(101).fill('?').join(','),Array(101).fill(1)),/parameter/);
  await assert.rejects(sqliteTransport(null).batch(Array(41)),/batch/);
});

test('post-write retry cannot reseed records or roll back, recovery preserves the new revision state',t=>{
  const f=fixture(t,58);
  assert.equal(f.run('cutover','--execute').code,0);
  f.db.exec(`UPDATE fp_core_record SET value='{"value":123}' WHERE kind='budgetField' AND id='balance';
    UPDATE fp_residual_workspace SET revision=revision+1;`);
  assert.equal(f.run('cutover','--execute').code,1);
  assert.equal(f.run('rollback','--execute').code,1);
  assert.equal(f.count('fp_legacy_fence'),1);
  const path=join(f.dir,'recovered.json');
  assert.equal(f.run('recover','--execute','--recovery-output-json',path).code,0);
  const budget=JSON.parse(JSON.parse(readFileSync(path,'utf8')).records['flowpay_guest_v2:budget']);
  assert.equal(budget.balance,123);
  assert.equal(budget.finance.history.length,58);
  assert.equal(f.db.prepare('SELECT data_json FROM user_data').get().data_json,f.source);
});

test('damaged staged positions fail before publication and rollback permits a clean retry',t=>{
  const f=fixture(t,51);
  assert.equal(f.run('cutover','--execute','--stop-core','1').code,2);
  f.db.exec('UPDATE fp_core_record SET position=position+1');
  assert.equal(f.run('cutover','--execute').code,1);
  assert.equal(f.count('fp_legacy_fence'),0);
  assert.equal(f.run('rollback','--execute').code,0);
  assert.equal(f.run('cutover','--execute').code,0);
  assert.equal(f.run('rollback','--execute').code,0);
  assert.equal(f.count('fp_legacy_fence'),0);
});

test('D1 request serialization and uncertain commit stop at the first failed response without replay',async t=>{
  const snapshot={CLOUDFLARE_ACCOUNT_ID:process.env.CLOUDFLARE_ACCOUNT_ID,CLOUDFLARE_API_TOKEN:process.env.CLOUDFLARE_API_TOKEN};
  t.after(()=>{
    for(const name of ['CLOUDFLARE_ACCOUNT_ID','CLOUDFLARE_API_TOKEN']){
      if(snapshot[name]===undefined)delete process.env[name];else process.env[name]=snapshot[name];
    }
  });
  process.env.CLOUDFLARE_ACCOUNT_ID='a'.repeat(32);
  process.env.CLOUDFLARE_API_TOKEN='fixture';
  const local=new DatabaseSync(':memory:');
  t.after(()=>local.close());
  local.exec('CREATE TABLE fixture (value TEXT)');
  let calls=0;
  t.mock.method(globalThis,'fetch',async (_url,request)=>{
    const {sql:text}=JSON.parse(request.body);
    assert.equal(request.redirect,'error');
    assert.equal(request.method,'POST');
    assert.ok(Buffer.byteLength(text+';\n')<=90000);
    local.exec(text);
    calls++;
    if(calls===2)return new Response('',{status:502});
    return Response.json({success:true,result:[{success:true,results:[]}]});
  });
  const options={database:'flowpay-full-guest-staging-banking'};
  assert.throws(()=>remoteTransport('database_id="unknown"',options));
  const db=remoteTransport('database_id="2541d171-bfaf-4094-b7d0-13490a778b5c"',options);
  const values=["apostrophe ' ? ;", "duplicate '' \u20ac", 'unreached'];
  await assert.rejects(db.batch(values.map(value=>db.prepare('INSERT INTO fixture VALUES(?)').bind(value))),/check committed/);
  assert.equal(calls,2);
  assert.deepEqual(local.prepare('SELECT value FROM fixture ORDER BY rowid').all().map(row=>row.value),values.slice(0,2));
});
