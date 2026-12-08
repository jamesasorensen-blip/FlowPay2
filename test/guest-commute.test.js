'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..','scripts',name),'utf8');
const core=read('guest-commute-model.txt');
const backup=read('guest-recovery-core.txt').replace('/* recovery-storage */',()=>read('guest-recovery-storage.txt'));
const {commute,recovery,fuel}=vm.runInNewContext(core+'\n'+read('guest-fuel-travel-model.txt')+'\n'+backup+
  '\n({commute:guestCommute,recovery:guestRecovery,fuel:guestFuelTravel})',{crypto:globalThis.crypto,TextEncoder,TextDecoder,btoa,atob,URL,URLSearchParams});
const plan={
  id:'plan-1',date:'2026-12-14',origin:'',destination:'Office',direction:'round-trip',trips:5,
  outbound:20,returnMiles:25,additional:15,mpg:30,price:3.125,grade:'Regular',
  category:'Cash',station:'station-1',stationName:'Test Fuel',priceSource:'Saved station report',
  minutes:50,hours:40,gross:1000,net:800,grossHourly:25,
  tolls:{amount:3,basis:'trip'},parking:{amount:18,basis:'period'},other:{amount:2,basis:'period'},
  project:true,linked:[],actual:null
};
const comparable=(n,expected)=>assert.ok(Math.abs(n-expected)<1e-8,`${n} versus ${expected}`);
test('computes asymmetric multi-day trips and keeps take-home separate',()=>{
  const result=commute.calculate(plan);
  assert.equal(result.distance,240);
  assert.equal(result.gallons,8);
  assert.equal(result.fuel,25);
  assert.equal(result.tolls,15);
  assert.equal(result.parking,18);
  assert.equal(result.other,2);
  assert.equal(result.total,60);
  assert.equal(result.share,7.5);
  assert.equal(result.remaining,740);
  assert.equal(result.netHourly,20);
  assert.equal(result.effective,18.5);
  comparable(result.withTime,740/(40+250/60));
  assert.equal(plan.net,800);
  assert.equal(commute.calculate({...plan,mpg:40}).fuel,18.75);
});

test('supports one way, one round trip, total round-trip mileage and pay-period incidentals',()=>{
  assert.equal(commute.calculate({...plan,direction:'one-way'}).distance,115);
  assert.equal(commute.calculate({...plan,trips:1}).distance,60);
  assert.equal(commute.calculate({...plan,direction:'round-trip-total',outbound:45}).distance,240);
  assert.equal(commute.calculate({...plan,trips:1}).tolls,3);
  const link=new URL(commute.directionsUrl('A & B','Town, NY'));
  assert.equal(link.searchParams.get('origin'),'A & B');
  assert.equal(link.searchParams.get('travelmode'),'driving');
});

test('selects exact grade and category, preserves price history, and compares detours',()=>{
  const report=(price,time,grade='Regular',category='Cash')=>({id:time,station:'station-1',price,time,grade,category});
  const old=report(2800,'2026-12-01T12:00:00Z');
  const latest=report(3125,'2026-12-03T12:00:00Z');
  const data={reports:[latest,report(2900,'2026-12-04T12:00:00Z','Premium'),old]};
  assert.equal(commute.quote(data,'station-1','regular','Cash'),latest);
  assert.equal(commute.quote(data,'station-1','Regular','Credit'),null);
  assert.equal(commute.quote(data,'station-1','Diesel','Cash'),null);
  assert.equal(fuel.freshness(latest.time,Date.parse('2026-12-07T12:00:00Z')),'Outdated');
  assert.equal(fuel.compare({reports:data.reports,purchases:[]},latest).delta,325);
  const override={...plan,price:2.875};
  assert.equal(commute.calculate(override).fuel,23);
  assert.equal(latest.price,3125);
  assert.ok(commute.comparison(plan,2.75,0).savings>0);
  assert.ok(commute.comparison(plan,2.75,80).savings<0);
});

test('uses known actuals, estimates missing values and handles loss and zero denominators',()=>{
  const completed=commute.calculate(plan,{distance:210,gallons:6.5,price:4,tolls:0,parking:null,minutes:180});
  assert.equal(completed.distance,210);
  assert.equal(completed.fuel,26);
  assert.equal(completed.parking,18);
  assert.equal(completed.total,46);
  assert.equal(completed.remaining,754);
  assert.equal(commute.calculate({...plan,net:30}).remaining,-30);
  assert.equal(commute.calculate({...plan,net:0,hours:0}).share,null);
  assert.equal(commute.calculate({...plan,net:0,hours:0}).withTime,null);
  for(const fields of [{mpg:0},{outbound:-1},{trips:1.2},{price:-1},{price:Infinity},{minutes:NaN}]){
    assert.throws(()=>commute.calculate({...plan,...fields}),/valid/);
  }
  assert.throws(()=>commute.calculate(plan,{distance:-1}),/valid/);
});

test('projection outlays respect opt-in and existing expense or fuel purchase links',()=>{
  const fuelTx={id:'fuel-purchase:1',date:plan.date,type:'expense',name:'Fuel at Test Fuel',amount:55,source:'fuel-purchase'};
  const fullTx={id:'full',date:plan.date,type:'expense',name:'Commute costs',amount:60};
  const budget={balance:300,paychecks:[{amount:800}],travelPlans:[plan],manualTransactions:[]};
  assert.equal(commute.outlays(budget)[0].cents,6000);
  assert.equal(commute.outlays({...budget,travelPlans:[{...plan,project:false}]}).length,0);
  assert.equal(commute.outlays({...budget,travelPlans:[{...plan,linked:[fuelTx.id]}],manualTransactions:[fuelTx]})[0].cents,3500);
  assert.equal(commute.outlays({...budget,manualTransactions:[fullTx]}).length,0);
  assert.equal(commute.validate([{...plan,linked:[fullTx.id]},{...plan,id:'plan-2',linked:[fullTx.id]}]),false);
  assert.equal(budget.balance,300);
  assert.equal(budget.paychecks[0].amount,800);
});

test('expected paycheck amount remains intact while opted-in travel affects the forecast and Safe to Spend',()=>{
  const budget={balance:300,paychecks:[{date:plan.date,amount:800,status:'actual'}],bills:[],
    includedNextMonthBillIds:[],manualTransactions:[],travelPlans:[plan]};
  const api=vm.runInNewContext(core+'\n'+read('guest-financial-accuracy.txt')+'\n({projected,safeBreakdown})',{
    state:budget,day:()=>plan.date,effectiveBalance:()=>budget.balance,num:value=>Number(value)||0,selectedBankBalance:()=>null,
    billsBetween:()=>[],isPaid:()=>false,
    plusDays:(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10),
    plusMonths:()=>plan.date,monthKey:date=>date.slice(0,7)
  });
  assert.equal(api.projected(plan.date,plan.date).ins,800);
  assert.equal(api.projected(plan.date,plan.date).outs,60);
  assert.equal(api.projected(plan.date,plan.date).series[0].balance,1040);
  assert.equal(api.safeBreakdown().travelTotal,60);
  assert.equal(api.safeBreakdown().safe,240);
  budget.travelPlans=[];
  assert.equal(api.projected(plan.date,plan.date).outs,0);
  assert.equal(api.safeBreakdown().safe,300);
});

test('guest backups round-trip travel plans and reject invalid records',async()=>{
  const records=Object.fromEntries(recovery.keys.map(key=>[key,null]));
  records.budget='{"balance":300}';
  assert.doesNotThrow(()=>recovery.validate(records));
  records.budget=JSON.stringify({balance:300,travelPlans:[{...plan,actual:{distance:210,gallons:6.5},detours:{'station-1':5}}]});
  const decoded=await recovery.decode(await recovery.encode(records,'','1.0.0'));
  assert.equal(decoded.records.budget,records.budget);
  records.budget=JSON.stringify({balance:300,travelPlans:[{...plan,mpg:0}]});
  assert.throws(()=>recovery.validate(records),/Invalid travel plan/);
});
