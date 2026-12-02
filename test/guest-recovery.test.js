'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const from=name=>fs.readFileSync(path.join(__dirname,'..','scripts',name),'utf8');
const code=from('guest-recovery-core.txt').replace('/* recovery-storage */',()=>from('guest-recovery-storage.txt'));
const recovery=vm.runInNewContext(code+'\nguestRecovery',{crypto:webcrypto,TextEncoder,TextDecoder,atob,btoa});
const prefix='flowpay_guest_v2:';
function memory(initial={}) {
  const data=new Map(Object.entries(initial));
  return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};
}
const budget='{"balance":420.01,"manualTransactions":[{"id":"one","date":"2026-04-01","amount":19,"type":"expense"}]}';
const shifts='[{"id":"shift","date":"2026-04-01","employer":"Fixture","minutes":120}]';
const workspace=()=>({...recovery.capture(memory()),budget,'insights-shifts-v1':shifts});

test('exports preserve exact budget bytes and ignore backup copies and unrelated credentials',async()=>{
  const storage=memory({[prefix+'budget']:budget,[prefix+'insights-shifts-v1']:shifts,
    [prefix+'previous-budget']:'exclude',auth_token:'exclude'});
  const records=recovery.capture(storage);
  const file=await recovery.encode(records,'','1.0.0');
  assert.equal(file.includes('exclude'),false);
  const restored=await recovery.decode(file);
  assert.equal(restored.appVersion,'1.0.0');
  assert.equal(restored.records.budget,budget);
  assert.equal(restored.records['insights-shifts-v1'],shifts);
  assert.equal(storage.getItem(prefix+'budget'),budget);
});

test('encrypted round trips, wrong passwords and altered ciphertext',async()=>{
  const pass='recovery fixture passphrase';
  const file=await recovery.encode(workspace(),pass);
  assert.equal(file.includes('420.01'),false);
  assert.equal((await recovery.decode(file,pass)).records.budget,budget);
  await assert.rejects(recovery.decode(file,'incorrect password'),/Incorrect password/);
  const broken=JSON.parse(file);
  broken.data=(broken.data[0]==='A'?'B':'A')+broken.data.slice(1);
  await assert.rejects(recovery.decode(JSON.stringify(broken),pass),/damaged/);
});

test('rejects corrupted, incomplete, oversized, unsupported and suspicious backups',async()=>{
  const file=JSON.parse(await recovery.encode(workspace()));
  await assert.rejects(recovery.decode(JSON.stringify({...file,payload:file.payload+' '})),/integrity/);
  await assert.rejects(recovery.decode(JSON.stringify({...file,version:2})),/Unsupported/);
  await assert.rejects(recovery.decode(' '.repeat(recovery.limit+1)),/limit/);
  await assert.rejects(recovery.decode('{"format":'),/JSON|position|input/);
  const records=workspace();
  delete records['returns-v1'];
  assert.throws(()=>recovery.validate(records),/missing/);
  assert.throws(()=>recovery.validate({...workspace(),budget:'{"balance":1,"access_token":"private"}'}),/credential/);
  assert.throws(()=>recovery.validate({...workspace(),budget:'{"balance":1e999}'}),/budget/);
});

test('rejects duplicate transactions and broken cross-record product links',()=>{
  const tx=JSON.parse(budget).manualTransactions[0];
  assert.throws(()=>recovery.validate({...workspace(),budget:JSON.stringify({balance:2,manualTransactions:[tx,tx]})}),/duplicate/);
  const data={products:[],quotes:[],fuel:[],lists:[{id:'list',name:'List',location:'',items:[{product:'missing'}]}],imports:[],budgets:{}};
  assert.throws(()=>recovery.validate({...workspace(),'smart-shopping-v1':JSON.stringify(data)}),/broken product/);
});

test('restore replaces multiple keys with exact bytes and detects stale previews',()=>{
  const storage=memory({[prefix+'budget']:'{ "balance": 700 }'});
  const before=recovery.capture(storage);
  assert.equal(recovery.restore(storage,before,workspace()),true);
  assert.equal(storage.getItem(prefix+'budget'),budget);
  assert.equal(storage.getItem(prefix+'insights-shifts-v1'),shifts);
  assert.equal(recovery.snapshots(storage)[0].records.budget,'{ "balance": 700 }');
  assert.throws(()=>recovery.restore(storage,before,workspace()),/changed after/);
});

test('quota failures before the journal or during writes preserve originals',()=>{
  for(const failure of [prefix+'recovery-journal-v1',prefix+'insights-shifts-v1']){
    const storage=memory({[prefix+'budget']:'{"balance":700}'});
    const before=recovery.capture(storage),set=storage.setItem;
    let once=true;
    storage.setItem=(key,value)=>{
      if(key===failure&&once){once=false;throw Error('Quota exceeded');}
      set(key,value);
    };
    assert.throws(()=>recovery.restore(storage,before,workspace()),/Quota|Original workspace/);
    assert.ok(recovery.same(before,recovery.capture(storage)));
    assert.equal(storage.getItem(prefix+'recovery-journal-v1'),null);
  }
});

test('interrupted restore rolls back on next startup, and freezes writes while the journal exists',()=>{
  const storage=memory({[prefix+'budget']:budget,[prefix+'insights-shifts-v1']:shifts,
    [prefix+'recovery-journal-v1']:JSON.stringify({version:1,before:{budget:'{"balance":700}','insights-shifts-v1':null}})});
  assert.throws(()=>recovery.write(storage,prefix+'budget','{"balance":1}'),/interrupted/);
  assert.equal(recovery.recover(storage),true);
  assert.equal(storage.getItem(prefix+'budget'),'{"balance":700}');
  assert.equal(storage.getItem(prefix+'insights-shifts-v1'),null);
  assert.equal(recovery.recover(storage),false);
});

test('selective groups exclude linked modules and destructive changes retain bounded copies',()=>{
  for(const dependent of ['budget','purchase-planner-v1','returns-v1','credit-debt-v1','smart-shopping-v1']){
    assert.equal(recovery.independent.includes(dependent),false);
  }
  const storage=memory({[prefix+'budget']:budget});
  recovery.write(storage,prefix+'budget','{"balance":439.01,"manualTransactions":[]}');
  assert.equal(recovery.snapshots(storage)[0].records.budget,budget);
  for(let i=1;i<6;i++){
    recovery.snapshot(storage,'test',{...workspace(),budget:JSON.stringify({balance:i})});
  }
  assert.equal(recovery.snapshots(storage).length,3);
});

test('all tracked modules round trip with linked card refunds, planner receipts and shopping rows',async()=>{
  const date='2026-04-01';
  const expense={id:'purchase:plan:'+date,name:'Fixture',date,amount:19,type:'expense'};
  const refund={id:'return-refund:receipt',name:'Refund',date,amount:4,type:'income',source:'returns-refund',expenseId:expense.id};
  const records={...workspace(),
    budget:JSON.stringify({balance:400,bills:[{id:'bill',name:'Bill',dueDate:date,amount:30}],
      manualTransactions:[expense,refund],theme:'dark'}),
    'tax-estimated-payments-2026':JSON.stringify(Array.from({length:4},()=>({federal:200,state:100}))),
    'insights-expense-categories-v1':JSON.stringify([[expense.id,'Groceries']]),
    'purchase-planner-v1':JSON.stringify({plans:[],completed:[{id:expense.id,name:'Fixture',date,cost:1900,recorded:true}]}),
    'returns-v1':JSON.stringify({purchases:[{id:'return',name:'Fixture',date,quantity:1,price:1900,payment:'Visa',
      expenseId:expense.id,warranties:[],returns:[{id:'case',receipts:[{id:'receipt',date,amount:400}]}]}]}),
    'credit-debt-v1':JSON.stringify({accounts:[{id:'card',name:'Card',balance:1000,frequency:'Monthly',billId:'bill',
      history:[],events:[]}],assets:[],scores:[],snapshots:[]}),
    'smart-shopping-v1':JSON.stringify({products:[{id:'product',name:'Fixture',size:1,unit:'each'}],
      quotes:[{id:'quote',product:'product',date,price:1900,retailer:'Store',location:'',size:1}],fuel:[],lists:[
      {id:'list',name:'List',location:'',items:[{product:'product',quantity:1}]}],imports:[],budgets:{}}),
    'activity-tab-collapsed':'true'
  };
  const decoded=await recovery.decode(await recovery.encode(records));
  assert.deepEqual({...decoded.records},records);
  assert.equal(decoded.warnings.length,0);
  assert.throws(()=>recovery.validate({...records,budget:JSON.stringify({balance:400,
    manualTransactions:[expense,{...refund,amount:5}]})}),/conflicts/);
});
