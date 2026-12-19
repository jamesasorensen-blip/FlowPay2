import {test} from 'node:test';
import assert from 'node:assert/strict';
import model from '../../scripts/private-banking-model.js';
import {localD1} from '../local-record-storage/fixtures.mjs';
import {splitSupportingRecords,readCoreWorkspace} from '../local-record-storage/core-workspace.mjs';
import {workspacePage} from '../local-record-storage/workspace-page.mjs';

const identity={workspace:'private-banking',owner:'owner'};
const accept='application/vnd.flowpay.workspace-v1+json';
test('private transport preserves Unicode, fallback and stale legacy conflicts',async()=>{
  const {sql,db,metrics}=localD1();
  const data={records:{unicode:'🌍日本'.repeat(80000)}};
  sql.exec('CREATE TABLE user_data(user_id TEXT,data_json TEXT,revision INTEGER,updated_at TEXT)');
  sql.prepare("INSERT INTO user_data VALUES ('owner',?,2,NULL)").run(JSON.stringify(data));
  const get=format=>workspacePage(db,identity,false,format);
  assert.deepEqual((await model.readWorkspacePages(get)).data,data);
  assert.deepEqual((await model.readWorkspacePages(()=>({data}))).data,data);
  assert.equal((await get(accept+';offset=96000;revision=1;storage=legacy')).conflict,true);
  assert.equal((await get(accept+';offset=1;revision=2;storage=core')).conflict,true);
  assert.equal((await workspacePage(db,{...identity,owner:'other'},false,accept)).exists,false);
  await assert.rejects(model.readWorkspacePages(async format=>{
    const result=await get(format);
    sql.exec('UPDATE user_data SET revision=revision+1');
    return result;
  }),/changed/);
  sql.close();
});

for(const count of [10,1050,2200,3700,8000])test('ordered full snapshot '+count,async()=>{
  const {sql,db,metrics}=localD1();
  const list=(n,make)=>Array.from({length:n},(_,i)=>({id:'r'+i,...make(i)}));
  const budget={balance:13.22,manualBalanceObservations:[{amount:13.22}],moneyPlanning:{goals:[{id:'g'}]},
    statementTransactions:list(count,i=>({signedCents:-i-1,date:'2026-03-08',description:'Shop 日本 '+i+'x'.repeat(125)})),
    bills:list(12,i=>({amount:i+1})),paychecks:[{id:'p',amount:2300}],manualTransactions:[]};
  const split=model.splitCoreWorkspace({[model.budgetKey]:JSON.stringify(budget),
    'flowpay_guest_v2:credit-debt-v1':JSON.stringify({accounts:[{id:'d',events:[],history:[]}]})});
  sql.exec("INSERT INTO fp_residual_workspace VALUES ('private-banking','owner','{\"records\":{}}',5,NULL)");
  const add=sql.prepare("INSERT INTO fp_core_record VALUES ('private-banking','owner',?,?,?,?)");
  for(const row of [...split.rows,...splitSupportingRecords(split.records)])add.run(row.kind,row.id,row.position,JSON.stringify(row.value));
  const full=await readCoreWorkspace(db,identity);
  const get=async format=>({...await workspacePage(db,identity,true,format),coreRecords:true});
  const start=performance.now();
  const read=await model.readWorkspacePages(get);
  console.log('snapshot',count,Buffer.byteLength(JSON.stringify(read.data)),metrics.batches-1,Math.round(performance.now()-start));
  assert.deepEqual(read.data,full.data);
  assert.deepEqual(JSON.parse(read.data.records[model.budgetKey]).statementTransactions,budget.statementTransactions);
  await assert.rejects(model.readWorkspacePages(async format=>{
    const result=await get(format);
    if(format!==accept)throw Error('disconnected');
    return result;
  }),/disconnected/);
  sql.close();
});
