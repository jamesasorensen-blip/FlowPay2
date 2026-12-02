'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function loadFunctions(file,names) {
  const source = fs.readFileSync(path.join(__dirname,'..','scripts',file),'utf8');
  const end = source.indexOf("  document.addEventListener('DOMContentLoaded'");
  assert.ok(end > 0);
  return vm.runInNewContext(source.slice(0,end) + 'return {' + names.join(',') + '}; })()', {URL,structuredClone});
}
const {deadline,eligibility,estimate,totals,quantityUsed,warrantyState,refundBudget,readBook,policyLink} =
  loadFunctions('guest-returns.txt',['deadline','eligibility','estimate','totals','quantityUsed','warrantyState','refundBudget','readBook','policyLink']);
const {insightsRows,insightsTotals} = loadFunctions('guest-financial-insights.txt',['insightsRows','insightsTotals']);

test('return and warranty deadlines use calendar dates and explicit overrides', () => {
  const purchase = {date:'2028-02-28',window:2};
  assert.equal(deadline(purchase),'2028-03-01');
  assert.equal(deadline({...purchase,deadline:'2028-02-29'}),'2028-02-29');
  assert.equal(deadline({...purchase,date:'2028-02-30'}),'');
  assert.equal(warrantyState({start:'2028-01-01',end:'2028-03-01'},'2028-02-29','2028-03-01'),'Expiring soon');
  assert.equal(warrantyState({start:'2028-01-01',end:'2028-02-28'},'2028-02-29','2028-03-01'),'Expired');
});

test('eligibility requires recorded evidence and never infers confirmation from a link', () => {
  const p = {date:'2028-02-28',window:2,evidence:'Confirmed eligible',policy:'https://example.com',verified:'2028-02-29'};
  assert.equal(eligibility(p,'2028-02-29'),'Potentially eligible');
  assert.equal(eligibility({...p,evidenceNote:'Retailer confirmation'},'2028-02-29'),'Confirmed eligible');
  assert.equal(eligibility({...p,verified:''},'2028-02-29'),'Unknown eligibility');
  assert.equal(eligibility({...p,evidence:'Ineligible'},'2028-02-29'),'Ineligible');
  assert.equal(policyLink('javascript:alert(0)'),'');
  assert.equal(policyLink('https://name:secret@example.com'),'');
});

test('estimated partial return fees, unsettled receipts and cancellation remain separate', () => {
  assert.equal(estimate({price:3000,quantity:3,fee:1250},2,350),1400);
  assert.equal(estimate({price:3000,quantity:3,fee:null},2,350),null);
  const partial = {id:'one',status:'Refund processing',quantity:2,expected:1400,receipts:[{amount:500}]};
  const canceled = {id:'two',status:'Canceled',quantity:1,expected:700,receipts:[]};
  assert.equal(totals(partial).outstanding,900);
  assert.equal(totals(canceled).outstanding,0);
  assert.equal(quantityUsed({returns:[partial,canceled]}),2);
  assert.equal(quantityUsed({returns:[{...partial,status:'Canceled'},canceled]}),2);
  assert.equal(totals({...partial,expected:null}).outstanding,null);
});

test('recording received cash uses a stable identifier, blocks reference duplicates and preserves input bytes', () => {
  const budget = {balance:100,manualTransactions:[{id:'original',type:'expense',amount:40}]};
  const before = JSON.stringify(budget);
  const purchase = {id:'purchase',name:'Tool',expenseId:'original'};
  const receipt = {id:'receipt',method:'Original payment method',amount:1200,date:'2028-02-29',reference:'Credit 1'};
  for (const method of ['Store credit','Exchange']) {
    assert.equal(refundBudget(budget,purchase,{...receipt,method}),null);
  }
  const posted = refundBudget(budget,purchase,receipt);
  assert.equal(posted.balance,112);
  assert.equal(posted.manualTransactions.at(-1).id,'return-refund:receipt');
  assert.equal(posted.manualTransactions.at(-1).expenseId,'original');
  assert.equal(refundBudget(posted,purchase,receipt),null);
  assert.equal(refundBudget(posted,purchase,{...receipt,id:'duplicate',reference:'credit 1'}),null);
  assert.throws(() => refundBudget(posted,purchase,{...receipt,id:'second',reference:'Credit 2',amount:3000}),/exceeds/);
  assert.equal(JSON.stringify(budget),before);
});

test('Financial Insights handles linked and unlinked refunds outside employment income', () => {
  const rows = insightsRows({
    paychecks:[{id:'pay',name:'Employer',date:'2028-02-29',amount:100,status:'received'}],
    manualTransactions:[
      {id:'expense',type:'expense',amount:40,date:'2028-02-28',category:'Supplies'},
      {id:'linked',type:'income',amount:12,date:'2028-02-29',source:'returns-refund',expenseId:'expense'},
      {id:'unlinked',type:'income',amount:8,date:'2028-02-29',source:'returns-refund'}
    ]
  });
  const result = insightsTotals(rows,'2028-02',29);
  assert.equal(result.income,10000);
  assert.equal(result.expense,2800);
  assert.equal(result.refund,800);
  assert.equal(result.remaining,8000);
  assert.equal(rows.find(row => row.refund && row.kind === 'expense').category,'Supplies');
  assert.equal(insightsTotals(rows,'2028-02',28).expense,4000);
  assert.equal(readBook(null).warningDays,14);
  assert.throws(() => readBook('{"warningDays":-1,"purchases":[]}'),/Invalid/);
});
