'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const test=require('node:test');
const source=name=>readFileSync(join(__dirname,'..','scripts',name+'.txt'),'utf8');
const model=runInNewContext(source('guest-money-planning')+'\nguestMoneyPlanning');
const today='2026-12-12';
const addDays=(start,days)=>new Date(Date.parse(start)+days*86400000).toISOString().slice(0,10);
const sample=()=>model.sample(today,addDays);
const budget=moneyPlanning=>({moneyPlanning});
const json=value=>JSON.parse(JSON.stringify(value));

test('scenario projections do not mutate confirmed money or persisted plans',()=>{
 const records=sample(), before=JSON.stringify(records);
 const scenario={current:50000,expected:40000,other:5000,hypothetical:20000,lost:45000,surprise:2300,
  allocations:{bills:60000,necessities:15000,goals:5000}};
 const result=model.allocate(scenario);
 assert.equal(result.current,50000);
 assert.equal(result.projected,0);
 assert.equal(result.flexible,-12300);
 assert.deepEqual(json(result.lines.filter(row=>row.funded).map(row=>[row.id,row.funded])),[['bills',60000],['necessities',10000]]);
 assert.equal(JSON.stringify(records),before);
});

test('600 dollars in six months proposes 100 a month, rounding up fractional cents',()=>{
 assert.equal(model.monthlyReserve(60000,today,'2027-06-12'),10000);
 assert.equal(model.monthlyReserve(60001,today,'2027-06-12'),10001);
 assert.equal(model.goalMonths({target:80000,saved:30000,monthly:13000}),4);
 assert.equal(model.goalMonths({target:80000,saved:30000,monthly:0}),null);
});

test('reserves are unique per source and month, and only approved outstanding amounts reduce Safe to Spend',()=>{
 let modelData=sample();
 const draft=modelData.reserves[0];
 assert.equal(model.reserve(budget(modelData),today),0);
 modelData=model.upsertReserve(modelData,{...draft,id:'unique-but-same-source',approved:true});
 assert.equal(modelData.reserves.length,1);
 assert.equal(model.reserve(budget(modelData),today),10000);
 assert.equal(model.reserve(budget(modelData),'2027-01-01'),0);
 modelData.reserves[0].expenseId='paid-existing';
 assert.equal(model.reserve(budget(modelData),today),0);
 assert.throws(()=>model.upsertReserve(modelData,{...draft,approved:true}),/recorded expense/);
});

test('completed maintenance, changed goals and deleted assets cannot leave unrelated holds',()=>{
 const data=sample();
 data.reserves[0].approved=true;
 data.tasks.find(t=>t.id===data.reserves[0].sourceId).complete=true;
 assert.equal(model.reserve(budget(data),today),0);
 data.goals.push({id:'asset-goal-sample-vehicle',name:'Replacement',target:50000,saved:0,monthly:10000});
 data.reserves.push({id:'replacement-hold',sourceId:'asset-goal-sample-vehicle',kind:'goal',name:'Replacement',
  date:today,approved:true,expenseId:'',amount:10000});
 const after=model.removeAsset(data,'sample-vehicle');
 assert.equal(after.reserves.length,0);
 assert.equal(after.goals.some(g=>g.id==='asset-goal-sample-vehicle'),false);
 assert.ok(model.validate(after));
});

test('planning records round-trip through the guest backup validator, while old budgets remain valid',()=>{
 const recovery=source('guest-recovery-core').replace('/* recovery-storage */',()=>source('guest-recovery-storage'));
 const api=runInNewContext([source('guest-money-planning'),recovery,'guestRecovery'].join('\n'));
 const existing={balance:532.15,bills:[],paychecks:[]};
 const record=value=>Object.fromEntries(api.keys.map(key=>[key,key==='budget'?JSON.stringify(value):null]));
 assert.equal(api.validate(record(existing)).issues.length,0);
 const data=sample();
 assert.equal(api.validate(record({...existing,moneyPlanning:data})).issues.length,0);
 data.reserves.push({...data.reserves[0],id:'duplicate'});
 assert.throws(()=>api.validate(record({...existing,moneyPlanning:data})), /Invalid Money Map or Upkeep records/);
});

test('asset photos are optional, stay within browser backup limits, and accept only bounded JPEG data',()=>{
 const data=sample();
 assert.ok(model.validate(data));
 data.assets[0].photo='data:image/jpeg;base64,/9j/AA==';
 assert.ok(model.validate(data));
 data.assets[0].photo='https://example.com/private.jpg';
 assert.equal(model.validate(data),false);
 data.assets[0].photo='data:image/jpeg;base64,'+'a'.repeat(96000);
 assert.equal(model.validate(data),false);
});

test('only synthetic planning sessions can invoke sample generators',()=>{
  assert.equal(model.samplesAllowed(),true);
  assert.equal(sample().assets.length,4);
  const real=runInNewContext(source('guest-money-planning')+'\nguestMoneyPlanning',{window:{privateConfirmSave(){}}});
  assert.equal(real.samplesAllowed(),false);
  assert.throws(()=>real.sampleAssets(today,addDays),/unavailable/);
  assert.throws(()=>real.sample(today,addDays),/unavailable/);
  assert.deepEqual(json(real.read(budget(sample()))),json(sample()));
});
