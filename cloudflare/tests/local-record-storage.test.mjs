import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {backup} from 'node:sqlite';
import {applyCorrection,readRecord,readHistory} from '../local-record-storage/finance.mjs';
import {stageMigration,recoverSource,readMigratedEvent,freezeLegacy,rollbackBeforeWrites,buildRecoverySnapshot} from '../local-record-storage/migration.mjs';
import model from '../../scripts/private-banking-model.js';
import {readCoreWorkspace,writeCoreWorkspace} from '../local-record-storage/core-workspace.mjs';
import {attachmentStorage} from '../local-record-storage/attachments.mjs';
import {localD1,memoryBucket} from '../local-record-storage/fixtures.mjs';

const a={workspace:'private-banking',owner:'fictional-a'}, b={workspace:'private-banking',owner:'fictional-b'};
const beta={workspace:'private-beta',owner:a.owner}, preview={workspace:'developer-preview',owner:a.owner};
const now='2026-12-16T14:00:00Z';
const source=JSON.stringify({records:{'flowpay_guest_v2:budget':JSON.stringify({
  balance:841,finance:{entries:[['bank:fictional',{type:'loan'}]],rules:[],history:[]}
})}});
const mutation=(id,revision,value,kind='override')=>({id,revision,value,kind});
const change=(id,changes,op='change')=>({id,changes,event:{id,v:1,op,time:now}});
const row=(db,identity=a)=>readRecord(db,identity,'override','bank:fictional');

test('record revisions, scoped access, atomic related mutations and idempotent replay',async()=>{
  const {db,sql}=localD1();
  try{
    for(const identity of [a,b,beta,preview])await stageMigration(db,identity,{source,revision:3});
    const correction=change('correction-a',[mutation('bank:fictional',1,{type:'shared',links:[{name:'Fictional participant',cents:50}]}),mutation('rule-1',0,{type:'shared'},'rule')]);
    assert.deepEqual(await applyCorrection(db,a,correction),await applyCorrection(db,a,correction));
    assert.equal((await row(db)).revision,2);
    assert.deepEqual((await row(db,b)).value,{type:'loan'});
    assert.deepEqual((await row(db,beta)).value,{type:'loan'});
    assert.deepEqual((await row(db,preview)).value,{type:'loan'});
    await assert.rejects(applyCorrection(db,a,change('atomic-conflict',[mutation('bank:fictional',2,{type:'taxRefund'}),mutation('rule-1',0,{type:'taxRefund'},'rule')])),{status:409});
    assert.equal((await row(db)).value.type,'shared');
    await assert.rejects(applyCorrection(db,a,{...correction,changes:[mutation('bank:fictional',2,null)]}),{status:409});
    const page=await readHistory(db,a);
    assert.equal(page.events.length,1);
    assert.equal(page.events[0].effects[0].before.type,'loan');
    await applyCorrection(db,a,change('undo-a',[mutation('bank:fictional',2,page.events[0].effects[0].before),mutation('rule-1',1,null,'rule')],'undo'));
    assert.equal((await row(db)).value.type,'loan');
    assert.equal((await readHistory(db,a,Number.MAX_SAFE_INTEGER,1)).next,2);
    assert.equal((await readHistory(db,b)).events.length,0);
    await assert.rejects(readHistory(db,null),{status:401});
  }finally{sql.close();}
});

test('actual D1 commit followed by a lost response is read back without a duplicate retry',async()=>{
  const {db,sql}=localD1();
  try{
    sql.exec('CREATE TABLE user_data(user_id TEXT PRIMARY KEY,data_json TEXT,revision INTEGER,updated_at TEXT)');
    sql.exec(readFileSync(new URL('../local-record-storage/legacy-fence.sql',import.meta.url),'utf8'));
    const key=model.budgetKey;
    const source=JSON.stringify({records:{[key]:JSON.stringify({balance:841,bills:[{id:'fixture',amount:10}]})}});
    sql.prepare('INSERT INTO user_data(user_id,data_json,revision) VALUES (?,?,3)').run(a.owner,source);
    await stageMigration(db,a,{source,revision:3},{requireFence:true});
    await freezeLegacy(db,a,3);
    const current=await readCoreWorkspace(db,a);
    const next={...current.data.records,[key]:JSON.stringify({balance:841,bills:[{id:'fixture',amount:20}]})};
    let attempts=0;
    const queue=model.workspaceSaveQueue({
      revision:current.revision,baseline:current.data.records,snapshot:()=>next,
      prepare:model.prepareCoreSave,matches:model.sameCoreWorkspace,
      put:async(revision,records,payload)=>{
        attempts++;
        await writeCoreWorkspace(db,a,{revision,...payload});
        throw Error('lost acknowledgement');
      },
      read:()=>readCoreWorkspace(db,a),change:()=>{}
    });
    assert.equal(await queue.flush(),true);
    assert.equal(attempts,1);
    assert.equal(await queue.flush(),true);
    assert.equal(attempts,1);
    assert.ok(model.sameCoreWorkspace(next,(await readCoreWorkspace(db,a)).data.records));
  }finally{sql.close();}
});

test('oversized legacy migration resumes, verifies and preserves source, balances and audit',async()=>{
  const {db,sql}=localD1();
  try{
    const entries=Array.from({length:2000},(_,i)=>['bank:'+i,{type:'taxRefund',inflow:{year:'2025',agency:'Synthetic'}}]);
    const history=[{title:'Reversed legacy event',undone:true,before:{entries:entries.concat(entries)}}];
    const raw=JSON.stringify({records:{'flowpay_guest_v2:budget':JSON.stringify({balance:742.15,finance:{entries,history}}),
      'flowpay_guest_v2:fictional-archive':'x'.repeat(700000)}});
    assert.ok(Buffer.byteLength(raw)>512000);
    assert.deepEqual(await stageMigration(db,a,{source:raw,revision:7},{stopAfter:1}),{active:false});
    assert.deepEqual((await readHistory(db,a)).events,[]);
    await assert.rejects(applyCorrection(db,a,change('inactive',[mutation('bank:0',0,null)])),{status:409});
    assert.deepEqual(await stageMigration(db,a,{source:raw,revision:7}),{active:true,records:2000,events:1});
    assert.deepEqual(await stageMigration(db,a,{source:raw,revision:7}),{active:true,records:2000,events:1});
    assert.deepEqual(await recoverSource(db,a),{source:raw,revision:7});
    assert.equal((await readRecord(db,a,'override','bank:5')).value.type,'taxRefund');
    assert.equal((await readHistory(db,a)).events[0].archived,true);
    assert.deepEqual(await readMigratedEvent(db,a,1),history[0]);
    assert.equal(await readMigratedEvent(db,b,1),null);
    await assert.rejects(stageMigration(db,a,{source:raw+' ',revision:7}),/source changed/);
    const duplicate=JSON.stringify({records:{'flowpay_guest_v2:budget':JSON.stringify({finance:{entries:[entries[0],entries[0]]}})}});
    await assert.rejects(stageMigration(db,b,{source:duplicate,revision:1}),/duplicate/);
  }finally{sql.close();}
});

test('private attachment prefixes isolate owners and workspace, and protect referenced files',async()=>{
  const store=attachmentStorage(memoryBucket());
  const bytes=Uint8Array.from([255,216,255,224,0,4,255,217]);
  const id=crypto.randomUUID();
  const data={id,bytes,purpose:'upkeep-photo',type:'image/jpeg',at:10};
  assert.deepEqual(await store.upload(a,data),await store.upload(a,data));
  assert.equal(await store.read(b,id),null);
  assert.equal(await store.read({...a,workspace:'preview'},id),null);
  await assert.rejects(store.remove(a,id,()=>true),/in use/);
  await store.remove(b,id,()=>false);
  assert.ok(await store.read(a,id));
  assert.deepEqual((await store.findOrphans(a,11,()=>false)).orphans,[id]);
  await assert.rejects(store.upload(a,{...data,type:'image/png'}),/unsupported/);
  await assert.rejects(store.upload(a,{...data,bytes:new Uint8Array(600000)}),/unsupported/);
  await store.remove(a,id,()=>false);
  assert.equal(await store.read(a,id),null);
});


test('local legacy writer fence rejects stale cutover and permits rollback only before the first new write',async()=>{
  const {db,sql}=localD1();
  try{
    sql.exec('CREATE TABLE user_data(user_id TEXT PRIMARY KEY,data_json TEXT,revision INTEGER,updated_at TEXT)');
    sql.exec(readFileSync(new URL('../local-record-storage/legacy-fence.sql',import.meta.url),'utf8'));
    const insert=sql.prepare('INSERT INTO user_data(user_id,data_json,revision) VALUES (?,?,?)');
    insert.run(a.owner,source,3);
    insert.run(b.owner,source,4);
    await stageMigration(db,a,{source,revision:3},{requireFence:true});
    await stageMigration(db,b,{source,revision:3},{requireFence:true});
    await assert.rejects(freezeLegacy(db,b,3),/changed/);
    await assert.rejects(applyCorrection(db,a,change('before-cutover',[mutation('bank:fictional',1,null)])),{status:409});
    sql.exec(`CREATE TRIGGER fail_residual_seed BEFORE INSERT ON fp_residual_workspace
      BEGIN SELECT RAISE(ABORT, 'synthetic cutover failure'); END`);
    await assert.rejects(freezeLegacy(db,a,3),/synthetic cutover failure/);
    assert.equal(sql.prepare('SELECT count(*) AS total FROM fp_legacy_fence').get().total,0);
    sql.exec('DROP TRIGGER fail_residual_seed');
    await freezeLegacy(db,a,3);
    assert.throws(()=>sql.prepare('UPDATE user_data SET revision=4 WHERE user_id=?').run(a.owner),/FP_LEGACY_FROZEN/);
    assert.throws(()=>sql.prepare('DELETE FROM user_data WHERE user_id=?').run(a.owner),/FP_LEGACY_FROZEN/);
    await rollbackBeforeWrites(db,a);
    assert.equal((await row(db)),null);
    await stageMigration(db,a,{source,revision:3},{requireFence:true});
    await freezeLegacy(db,a,3);
    await applyCorrection(db,a,change('new-write',[mutation('bank:fictional',1,{type:'taxRefund'})]));
    await assert.rejects(rollbackBeforeWrites(db,a),/require reviewed/);
    assert.equal((await row(db)).value.type,'taxRefund');
    assert.throws(()=>sql.prepare('UPDATE user_data SET revision=4 WHERE user_id=?').run(a.owner),/FP_LEGACY_FROZEN/);
  }finally{sql.close();}
});

test('migrated overrides and rules produce the same shared expenses, earnings and cash totals',async()=>{
  const {db,sql}=localD1();
  try{
    const code=readFileSync(new URL('../../scripts/guest-finance-model.txt',import.meta.url),'utf8');
    const finance=Function(code+';return financeModel()')();
    const rules=[{id:'rent-rule',type:'expense',incoming:false,party:'Synthetic Rent',parts:[{name:'Roommate',value:5000,unit:'%'}]}];
    const entries=[['deposit',{type:'reimbursement',links:[{key:'rent',name:'Roommate',amount:23000}]}],
      ['pay',{type:'employment'}],['borrow',{type:'loan'}],['refund',{type:'taxRefund'}]];
    const budget={balance:740,finance:{rules,entries}};
    const dated='2026-12-16';
    const sample=[
      {key:'rent',incoming:false,cents:100001,date:dated,party:'Synthetic Rent',base:'expense'},
      {key:'deposit',incoming:true,cents:23000,date:dated,base:'review'},
      {key:'pay',incoming:true,cents:42000,date:dated,base:'review'},
      {key:'borrow',incoming:true,cents:75000,date:dated,base:'review'},
      {key:'refund',incoming:true,cents:31000,date:dated,base:'review'}
    ];
    const raw=JSON.stringify({records:{'flowpay_guest_v2:budget':JSON.stringify(budget)}});
    await stageMigration(db,a,{source:raw,revision:8});
    const landed={rules:[],entries:[]};
    for(const rule of rules)landed.rules.push((await readRecord(db,a,'rule',rule.id)).value);
    for(const [id] of entries)landed.entries.push([id,(await readRecord(db,a,'override',id)).value]);
    const before=finance.evaluate(sample,budget.finance,dated), after=finance.evaluate(sample,landed,dated);
    assert.deepEqual(after,before);
    assert.deepEqual(finance.project(after),finance.project(before));
    assert.deepEqual(finance.project(after,true),finance.project(before,true));
    assert.equal((await recoverSource(db,a)).source,raw);
  }finally{sql.close();}
});


test('forward recovery exports legacy data, latest residual bills, new corrections and rules',async()=>{
 const {db,sql}=localD1();
 try{
  await stageMigration(db,a,{source,revision:3});
  await applyCorrection(db,a,change('new-classification',[mutation('bank:fictional',1,{type:'taxRefund'}),
    mutation('new-rule',0,{id:'new-rule',type:'expense'},'rule')]));
  const residual={records:{'flowpay_guest_v2:budget':JSON.stringify({balance:841,bills:[{id:'synthetic-bill',amount:350}]})}};
  let interrupted=true;
  const interruptedDb={prepare(query){
    if(interrupted&&query.includes('FROM fp_finance_event'))throw Error('interrupted recovery');
    return db.prepare(query);
  }};
  await assert.rejects(buildRecoverySnapshot(interruptedDb,a,residual),/interrupted recovery/);
  interrupted=false;
  const result=await buildRecoverySnapshot(db,a,residual);
  const restored=JSON.parse(result.records['flowpay_guest_v2:budget']);
  assert.equal(restored.balance,841);
  assert.deepEqual(restored.bills,[{id:'synthetic-bill',amount:350}]);
  assert.deepEqual(restored.finance.entries,[['bank:fictional',{type:'taxRefund'}]]);
  assert.equal(restored.finance.rules[0].id,'new-rule');
  assert.equal(restored.finance.history[0].id,'new-classification');
  assert.equal((await recoverSource(db,a)).source,source);
 }finally{sql.close();}
});

test('a local database restore preserves the legacy backup, latest residual workspace and audit',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'flowpay-restore-'));
  const backupPath=join(directory,'backup.sqlite');
  const fixture=localD1();
  const {db,sql}=fixture;
  let restored;
  try{
    const key='flowpay_guest_v2:budget';
    const debtKey='flowpay_guest_v2:credit-debt-v1';
    const logo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/f4sAAAAASUVORK5CYII=';
    const original=JSON.parse(source);
    const budget=JSON.parse(original.records[key]);
    budget.bills=[{id:'keep',amount:100},{id:'remove',amount:20}];
    original.records[key]=JSON.stringify(budget);
    original.records[debtKey]=JSON.stringify({accounts:[{id:'synthetic-card',appearance:{logo}}]});
    const originalBytes=JSON.stringify(original);
    sql.exec('CREATE TABLE user_data(user_id TEXT PRIMARY KEY,data_json TEXT,revision INTEGER,updated_at TEXT)');
    sql.exec(readFileSync(new URL('../local-record-storage/legacy-fence.sql',import.meta.url),'utf8'));
    sql.prepare('INSERT INTO user_data(user_id,data_json,revision) VALUES (?,?,?)').run(a.owner,originalBytes,3);
    await stageMigration(db,a,{source:originalBytes,revision:3},{requireFence:true});
    await freezeLegacy(db,a,3);
    await applyCorrection(db,a,change('post-cutover',[mutation('bank:fictional',1,null),
      mutation('rule-restore',0,{id:'rule-restore',type:'expense'},'rule')]));
    const current={records:{[debtKey]:original.records[debtKey],[key]:JSON.stringify({balance:841,bills:[{id:'keep',amount:110},{id:'new',amount:30}],
      paychecks:[{id:'new-paycheck',amount:400}]})}};
    const previous=(await readCoreWorkspace(db,a)).data.records;
    await writeCoreWorkspace(db,a,{revision:3,...model.coreWorkspacePatch(previous,current.records)});
    await backup(sql,backupPath);
    // Simulate losing the active database after the backup completed.
    sql.exec('DELETE FROM fp_finance_record; DELETE FROM fp_finance_event; DELETE FROM fp_residual_workspace');
    for(let attempt=0;attempt<2;attempt++){
      restored=localD1(backupPath);
      assert.equal(restored.sql.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
      assert.equal((await recoverSource(restored.db,a)).source,originalBytes);
      assert.equal((await row(restored.db)).value,null);
      assert.equal((await readHistory(restored.db,a)).events[0].id,'post-cutover');
      const residual=await readCoreWorkspace(restored.db,a);
      assert.equal(residual.revision,4);
      assert.equal(JSON.parse(residual.data.records[debtKey]).accounts[0].appearance.logo,logo);
      assert.ok(model.sameCoreWorkspace(residual.data.records,current.records));
      assert.throws(()=>restored.sql.prepare('UPDATE user_data SET revision=4 WHERE user_id=?').run(a.owner),/FP_LEGACY_FROZEN/);
      restored.sql.close();
      restored=undefined;
    }
  }finally{
    restored?.sql.close();
    sql.close();
    rmSync(backupPath,{force:true});
    rmdirSync(directory);
  }
});

test('cutover preserves numerical cash, bill, calendar, paycheck, debt and tax totals',async()=>{
 const {db,sql}=localD1();
 try{
  const script=name=>readFileSync(new URL('../../scripts/'+name+'.txt',import.meta.url),'utf8');
  const key=model.budgetKey,debtKey='flowpay_guest_v2:credit-debt-v1',taxKey='flowpay_guest_v2:tax-estimated-payments-2026';
  const date='2026-12-15';
  const budget={balance:1050.12,essentialSpending:80.11,emergencyBuffer:40,pendingTransactions:12.30,includedNextMonthBillIds:[],
    bills:[{id:'internet',name:'Internet',amount:84.75,frequency:'monthly',dueDate:'2026-12-16'}],paidOccurrences:[],
    paychecks:[{id:'pay',name:'Fictional Payroll',status:'actual',amount:600.25,date:'2026-12-18'},
      {id:'possible',name:'Other Payroll',status:'potential',amount:120,date:'2026-12-19'},
      {id:'received',name:'Fictional Payroll',status:'received',amount:500.12,date}],
    manualTransactions:[{id:'payment',source:'debt-payment',billKey:'internet|2026-12-16',billAllocation:2000}],
    statementTransactions:[{id:'fictional-income',date,description:'Fictional Payroll',kind:'payroll',employer:'Fictional Payroll',signedCents:44123},
      {id:'duplicate-pay',date,description:'Already received',kind:'payroll',employer:'Fictional Payroll',signedCents:50012}]};
  const debt={accounts:[{id:'loan',type:'Auto loan',apr:750,balance:80000,payment:15000,frequency:'Monthly',
    events:[{id:'payment-1',principal:12000,interest:1563}],history:[{date,balance:80000}]}]};
  const tax=Array.from({length:4},(_,i)=>({federal:10001+i,state:2250}));
  const records={[key]:JSON.stringify(budget),[debtKey]:JSON.stringify(debt),[taxKey]:JSON.stringify(tax)};
  const financial=Function('state','num','day','plusDays','plusMonths','monthKey','effectiveBalance',
    'selectedBankBalance','occurrences','billsBetween','isPaid',script('guest-financial-accuracy')+
    ';return {safe:safeBreakdown(),calendar:guestCalendarPeriod(day(),"2026-12-31"),income:guestExpectedCashSummary(day(),"2026-12-31")}');
  const payoff=Function('accounts','date',script('guest-debt-model')+';return simulate(accounts,date,0,"snowball")');
  const statements=Function(script('guest-statement-model')+';return guestStatements')();
  function totals(data){
   const state=JSON.parse(data[key]);
   const storedDebt=JSON.parse(data[debtKey]);
   const quarter=JSON.parse(data[taxKey]);
   const add=(value,days)=>new Date(Date.parse(value)+days*86400000).toISOString().slice(0,10);
   const accounts=[{id:'cash',type:'depository',subtype:'checking',currency:'USD',available_balance:1000.25,current_balance:1050.12}];
   state.bankAccountId='cash';
   const cash=model.availableFunds(state,[],accounts);
   const occurrences=(bill,start,end)=>[bill.dueDate,'2027-01-16'].filter(due=>due>=start&&due<=end)
    .map(due=>({bill,date:due,key:bill.id+'|'+due}));
   const projection=financial(state,Number,()=>date,add,()=> '2027-01-15',value=>value.slice(0,7),
    ()=>cash,()=>cash,occurrences,(start,end)=>state.bills.flatMap(bill=>occurrences(bill,start,end)),()=>false);
   return {cash,safe:projection.safe.safe,projected:projection.calendar.rows.at(-1).balance,
    billTotal:projection.calendar.bills,expected:projection.income.expected,potential:projection.income.potential,
    payoff:payoff(storedDebt.accounts,date),payroll:statements.payrollRows(state).reduce((sum,row)=>sum+statements.paycheck(row).amount,0),
    taxes:quarter.reduce((sum,row)=>sum+row.federal+row.state,0)};
  }
  const raw=JSON.stringify({records});
  sql.exec('CREATE TABLE user_data(user_id TEXT PRIMARY KEY,data_json TEXT,revision INTEGER,updated_at TEXT)');
  sql.exec(readFileSync(new URL('../local-record-storage/legacy-fence.sql',import.meta.url),'utf8'));
  sql.prepare('INSERT INTO user_data(user_id,data_json,revision) VALUES (?,?,3)').run(a.owner,raw);
  await stageMigration(db,a,{source:raw,revision:3},{requireFence:true});
  await freezeLegacy(db,a,3);
  const before=totals(records), landed=await readCoreWorkspace(db,a);
  assert.deepEqual(totals(landed.data.records),before);
  assert.equal(before.billTotal,64.75);
  assert.equal(before.expected,600.25);
  assert.equal(before.potential,120);
  assert.equal(before.payroll,441.23);
  assert.equal(before.taxes,49010);
  assert.ok(before.payoff.interest>0);
  const updated={...landed.data.records,[key]:JSON.stringify({...JSON.parse(landed.data.records[key]),bills:[]})};
  const write={revision:3,...model.coreWorkspacePatch(landed.data.records,updated)};
  await writeCoreWorkspace(db,a,write);
  await assert.rejects(writeCoreWorkspace(db,a,write),{status:409});
  const changed=totals((await readCoreWorkspace(db,a)).data.records);
  assert.equal(changed.billTotal,0);
  assert.equal(Math.round((changed.safe-before.safe)*100),6475);
  assert.equal(Math.round((changed.projected-before.projected)*100),6475);
  assert.deepEqual(changed.payoff,before.payoff);
 }finally{sql.close();}
});
