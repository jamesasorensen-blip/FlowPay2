'use strict';
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const {gunzipSync} = require('node:zlib');
const read = file => readFileSync(join(__dirname,'..','scripts',file),'utf8');
const model = read('guest-fuel-travel-model.txt');
const recoverySource = read('guest-recovery-core.txt')
  .replace('/* recovery-storage */',()=>read('guest-recovery-storage.txt'));
const {ft,recovery} = runInNewContext(model+'\n'+recoverySource+
  '\n({ft:guestFuelTravel,recovery:guestRecovery})',{crypto:globalThis.crypto,TextEncoder,TextDecoder,atob,btoa});

const station = {id:'station-one',name:'Fuel Stop',state:'NY',city:'Albany',address:'1 Main St.',zip:'',
  favorite:true,archived:false};
const report = (id,time,price,grade='Regular',category='Cash') => ({
  id, station:station.id, time:'2026-12-0'+time+'T12:00:00.000Z', price, grade, category
});
const purchase = {...report('purchase',3,3000),date:'2026-12-03',gallons:12345,vehicle:'Test car'};

test('recognizes only supported station brand prefixes and bundles each logo',()=>{
  const brands = {
    ' bp ':'bp','B.P. #123':'bp','SHELL - Main Street':'shell','Chevron Food Mart':'chevron',
    'Exxon #4':'exxon','Mobil Travel Center':'mobil','Sunoco':'sunoco','ARCO':'arco',
    'Texaco Station':'texaco','CITGO Express':'citgo','7-Eleven':'7-eleven'
  };
  for (const [name,brand] of Object.entries(brands)) {
    assert.equal(ft.stationBrand(name),brand);
    assert.match(read('station-logos/'+brand+'.svg'),/<svg\b/);
  }
  for (const name of ['Community BP','Shellfish Market','Mobile Fuel','BPS Fuel','Independent Gas']) {
    assert.equal(ft.stationBrand(name),null);
  }
});

test('compares earlier purchases or reports only for the same station, grade and category',()=>{
  const old=report('older',1,2500);
  const data={stations:[station],reports:[old],purchases:[purchase]};
  for (const [price,delta,percent] of [[3500,500,16.6666666667],[2750,-250,-8.3333333333],[3000,0,0]]) {
    const result=ft.compare(data,report('current',4,price));
    assert.equal(result.source,'Last purchase');
    assert.equal(result.previous.time,purchase.time);
    assert.equal(result.delta,delta);
    assert.ok(Math.abs(result.percent-percent)<1e-9);
  }
  assert.equal(ft.compare(data,report('diesel',4,3499,'Diesel')),null);
  assert.equal(ft.compare(data,report('credit',4,3499,'Regular','Credit')),null);
  assert.equal(ft.compare(data,{...report('other',4,3499),station:'other'}),null);
  assert.equal(ft.compare({...data,purchases:[]},report('current',4,2800)).source,'Previous report');
  assert.equal(ft.compare(data,purchase,true),null);
  assert.equal(ft.compare(data,{...purchase,id:'later',time:'2026-12-06T12:00:00Z',price:3100},true).delta,100);
});

test('handles freshness boundaries, thousandths, rounding, and potential duplicate addresses',()=>{
  const now=Date.parse('2026-12-07T12:00:00Z');
  const age=ms=>new Date(now-ms).toISOString();
  assert.equal(ft.freshness(age(86399999),now),'Recently reported');
  assert.equal(ft.freshness(age(86400000),now),'May be outdated');
  assert.equal(ft.freshness(age(259200000),now),'May be outdated');
  assert.equal(ft.freshness(age(259200001),now),'Outdated');
  assert.equal(ft.decimal('3.129'),3129);
  assert.throws(()=>ft.decimal('3.1291'),/three decimal/);
  assert.throws(()=>ft.decimal('0'),/greater than zero/);
  assert.equal(ft.cost(3129,12345),3863);
  assert.equal(ft.duplicateStation(station,{...station,id:'two',address:'1 MAIN ST'}),true);
  assert.equal(ft.duplicateStation(station,{...station,id:'two',state:'NJ'}),false);
});

test('looks up EPA variants without substituting another body style or vehicle',()=>{
  const catalog=JSON.parse(gunzipSync(readFileSync(join(__dirname,'..','scripts','guest-vehicle-catalog.json.gz'))));
  const matches=ft.vehicleMatches(catalog,2025,'honda','Civic','Sedan');
  assert.ok(matches.length>1);
  assert.ok(matches.every(row=>row.slice(4,7).every(value=>value>0) && /Civic/.test(row[7])));
  assert.equal(ft.vehicleMatches(catalog,2025,'Honda','Nonexistent','Sedan').length,0);
  const wagon=['1','Small Station Wagons','Manual','Regular',26,34,29,'Sample Wagon','Sample'];
  const sedan=['2','Compact Cars','Automatic','Regular',28,36,31,'Sample Sedan','Sample'];
  const fixture={2025:{Example:{'Sample Wagon':[wagon],'Sample Sedan':[sedan]}}};
  assert.equal(ft.vehicleMatches(fixture,2025,'example','Sample','Sedan')[0][0],'2');
  assert.equal(ft.vehicleMatches(fixture,2025,'Example','Sample','Wagon')[0][0],'1');
});

test('computes quarter through full tank estimates from gallons and price, rounded once',()=>{
  const fills=ft.fillCosts(3129,16000);
  assert.equal(JSON.stringify(fills.map(row=>row.gallons)),JSON.stringify([4,8,12,16]));
  assert.equal(JSON.stringify(fills.map(row=>row.cents)),JSON.stringify([1252,2503,3755,5006]));
  assert.equal(ft.fillCosts(3999,15001)[0].gallons,3.75025);
  assert.equal(ft.fillCosts(3999,15001)[0].cents,1500);
});

test('only explicit posting allocates a ledger expense, and a second posting is rejected',()=>{
  const budget={balance:100,manualTransactions:[],bills:[{id:'untouched'}]};
  const saved=ft.post(budget,purchase,station);
  assert.equal(budget.balance,100);
  assert.equal(budget.manualTransactions.length,0);
  assert.equal(saved.balance,62.96);
  assert.equal(saved.manualTransactions[0].id,'fuel-purchase:purchase');
  assert.equal(saved.manualTransactions[0].type,'expense');
  assert.equal(saved.manualTransactions[0].amount,37.04);
  assert.equal(saved.bills,budget.bills);
  assert.throws(()=>ft.post(saved,purchase,station),/already recorded/);
});

test('existing guest backups stay readable and fuel records round-trip with their budget',async()=>{
  const shopping={products:[],quotes:[],lists:[],budgets:{},fuel:[],imports:[]};
  const records=Object.fromEntries(recovery.keys.map(key=>[key,null]));
  records.budget='{"balance":100}';
  records['smart-shopping-v1']=JSON.stringify(shopping);
  assert.doesNotThrow(()=>recovery.validate(records));
  const vehicle={id:'epa-car',year:2025,make:'Honda',model:'Civic',style:'Sedan',grade:'Regular',
    capacity:14000,cityMpg:30000,highwayMpg:39000,combinedMpg:34000,epaId:'12345',source:'EPA with edits'};
  shopping.fuelTravel={stations:[station],reports:[report('report',2,2499)],purchases:[purchase],
    vehicles:[vehicle],activeVehicleId:vehicle.id};
  records['smart-shopping-v1']=JSON.stringify(shopping);
  const restored=await recovery.decode(await recovery.encode(records,'','1.0.0'));
  assert.equal(restored.records['smart-shopping-v1'],records['smart-shopping-v1']);
  assert.equal(restored.records.budget,records.budget);
  shopping.fuelTravel.activeVehicleId='missing-vehicle';
  records['smart-shopping-v1']=JSON.stringify(shopping);
  assert.throws(()=>recovery.validate(records),/Invalid Fuel & Travel records/);
  shopping.fuelTravel.activeVehicleId=vehicle.id;
  shopping.fuelTravel.reports[0].station='missing';
  records['smart-shopping-v1']=JSON.stringify(shopping);
  assert.throws(()=>recovery.validate(records),/Invalid Fuel & Travel records/);
});
