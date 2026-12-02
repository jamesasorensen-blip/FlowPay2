'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const {execFileSync} = require('node:child_process');

const file = name => path.join(__dirname, '..', name);
const runtime = fs.readFileSync(file('scripts/guest-purchase-planner.txt'), 'utf8');
const boundary = runtime.indexOf("  document.addEventListener('DOMContentLoaded'");
assert.ok(boundary > 0);
const {purchaseTotal, purchaseURL, nextPurchaseDate, purchaseAffordability, purchaseExpenseExists, purchaseRead} =
  vm.runInNewContext(runtime.slice(0,boundary) +
    'return {purchaseTotal,purchaseURL,nextPurchaseDate,purchaseAffordability,purchaseExpenseExists,purchaseRead}; })()', {URL});

test('purchase costs use integer cents, quantity, subtotal tax and one delivery fee',()=>{
  assert.equal(purchaseTotal({price:15000,quantity:2,taxBps:600,shipping:1200}),33000);
  assert.equal(purchaseTotal({price:1,quantity:1,taxBps:5000,shipping:0}),2);
  assert.equal(purchaseTotal({price:100000000,quantity:10000,taxBps:9999,shipping:0}),1999900000000);
});

test('recurrence preserves the original monthly day at short months',()=>{
  assert.equal(nextPurchaseDate('2028-01-31','monthly','2028-01-31'),'2028-02-29');
  assert.equal(nextPurchaseDate('2028-02-29','monthly','2028-01-31'),'2028-03-31');
  assert.equal(nextPurchaseDate('2026-12-29','weekly','2026-12-29'),'2027-01-05');
  assert.equal(nextPurchaseDate('2026-12-29','once','2026-12-29'),null);
});

test('affordability differentiates expected from earlier conditional income',()=>{
  const expected = [{date:'2026-05-15',cents:50000}], conditional = [{date:'2026-05-13',cents:40000}];
  assert.deepEqual({...purchaseAffordability(20000,20000,expected,conditional)},{kind:'now'});
  assert.deepEqual({...purchaseAffordability(33000,20000,expected,conditional)},
    {kind:'conditional',date:'2026-05-13',expectedDate:'2026-05-15'});
  assert.deepEqual({...purchaseAffordability(48000,20000,expected,conditional)},{kind:'expected',date:'2026-05-15'});
  assert.deepEqual({...purchaseAffordability(51000,20000,expected,conditional)},{kind:'unaffordable'});
});

test('product links accept ordinary HTTP URLs and refuse scripts and URL credentials',()=>{
  assert.equal(purchaseURL('https://example.invalid/product'),'https://example.invalid/product');
  for(const url of ['javascript:alert(1)','data:text/html,hello','https://a:b@example.invalid/','//example.invalid'])assert.equal(purchaseURL(url),null);
});

test('duplicate expense checks use a stable occurrence ID and corrupt planner data is rejected',()=>{
  const id='purchase:abc:2026-05-31';
  assert.equal(purchaseExpenseExists({manualTransactions:[{id}]},id),true);
  assert.equal(purchaseExpenseExists({manualTransactions:[{id}]},'purchase:abc:2026-06-30'),false);
  assert.equal(purchaseExpenseExists(null,id),false);
  assert.equal(purchaseRead(null).plans.length,0);
  assert.throws(()=>purchaseRead('{"plans":[{"id":"x"}],"completed":[]}'));
});

test('guest calendar and Safe to Spend reuse the same bills without reserving settled bills twice',()=>{
  execFileSync(process.execPath,[file('scripts/build-guest-demo.mjs')]);
  const html=fs.readFileSync(file('guest-demo.html'),'utf8');
  const extract = name => {
    const start=html.indexOf('function '+name+'(');
    const end=html.indexOf('\n',start);
    assert.ok(start>=0 && end>start);
    return html.slice(start,end);
  };
  const context = vm.createContext({
    day:()=> '2026-05-10',
    plusDays:(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10),
    plusMonths:()=> '2026-06-10', monthKey:date=>date.slice(0,7), payOnDate:p=>p.date,
    effectiveBalance:()=>400, selectedBankBalance:()=>null, num:Number, isPaid:()=>false,
    billsBetween:(start,end)=>[{date:'2026-05-12',key:'bill',bill:{id:'bill',amount:90}}].filter(o=>o.date>=start&&o.date<=end),
    unpaidMonth:()=>[],
    state:{includedNextMonthBillIds:[],essentialSpending:50,pendingTransactions:20,emergencyBuffer:40,
      paychecks:[{date:'2026-05-15',status:'actual',amount:500},{date:'2026-05-13',status:'potential',amount:300}]}
  });
  vm.runInContext(['projected','nextPayDate','safeBreakdown'].map(extract).join('\n'),context);
  assert.equal(vm.runInContext('safeBreakdown().safe',context),200);
  assert.equal(vm.runInContext('safeBreakdown("2026-05-13",projected(day(),"2026-05-13").series.at(-1).balance,true).safe',context),500);
  assert.equal(vm.runInContext('safeBreakdown("2026-05-15",projected(day(),"2026-05-15",p=>p.status==="actual").series.at(-1).balance,true).safe',context),700);
});
