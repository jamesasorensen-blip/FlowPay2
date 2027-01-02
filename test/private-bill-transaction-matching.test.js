'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const m=require('../scripts/private-banking-model.js');
const budget=()=>({bankAccountId:'checking',balance:200,bills:[{id:'internet',name:'Internet',frequency:'monthly',dueDate:'2026-12-15',amount:70}],bankDecisions:[],manualTransactions:[]});
const tx=(id,amount,date,extra={})=>({id,amount,transaction_date:date,account_id:'checking',currency:'USD',pending:false,merchant_name:'Internet',description:'Internet debit',...extra});
const table=(...rows)=>new Map(rows.map(t=>[t.id,t]));
const full=(t,date)=>({bankId:t.id,kind:'bill',target:'internet|'+date,complete:true,signature:m.signature(t),cash:'included',at:'2027-01-02T14:00:00Z'});
const occurrence=(b,date)=>({bill:b.bills[0],key:'internet|'+date,date});
test('a lower posted full payment marks its occurrence at the actual amount and updates future recurring bills',()=>{
  const b=budget(), t=tx('dec',59.25,'2026-12-13'), banks=table(t);
  b.bankDecisions.push(full(t,'2026-12-15'));
  m.updateRecurringBillAmount(b,banks,'internet',true);
  assert.equal(b.bills[0].amount,59.25);
  assert.equal(b.bills[0].dueDate,'2026-12-15');
  assert.equal(m.fullBillAmount(b,banks,occurrence(b,'2026-12-15')),59.25);
  assert.equal(m.fullBillAmount(b,banks,occurrence(b,'2027-01-15')),null);
  assert.equal(m.cents(b.bills[0].amount)-m.cents(t.amount),0);
  assert.equal(m.availableFunds(b,banks,[{id:'checking',type:'depository',currency:'USD',available_balance:120}]),120);
});
test('newest occurrence controls the forecast; older paid rows retain actual posting values; undo restores previous and then manual estimate',()=>{
  const b=budget(), old=tx('dec',59.25,'2026-12-13'), next=tx('jan',82.5,'2027-01-01'), banks=table(old,next);
  b.bankDecisions.push(full(next,'2027-01-15'));
  m.updateRecurringBillAmount(b,banks,'internet',true);
  assert.equal(b.bills[0].amount,82.5);
  b.bankDecisions.push(full(old,'2026-12-15'));
  m.updateRecurringBillAmount(b,banks,'internet',true);
  assert.equal(b.bills[0].amount,82.5);
  assert.equal(m.fullBillAmount(b,banks,occurrence(b,'2026-12-15')),59.25);
  assert.equal(m.fullBillAmount(b,banks,occurrence(b,'2027-01-15')),82.5);
  b.bankDecisions.push({bankId:'jan',kind:'undo'});
  m.updateRecurringBillAmount(b,banks,'internet');
  assert.equal(b.bills[0].amount,59.25);
  assert.equal(m.fullBillAmount(b,banks,occurrence(b,'2027-01-15')),null);
  b.bankDecisions.push({bankId:'dec',kind:'undo'});
  m.updateRecurringBillAmount(b,banks,'internet');
  assert.equal(b.bills[0].amount,70);
  assert.equal(b.bills[0].bankAmountSource,undefined);
});
test('partial payments do not overwrite recurring value; changed or non-posted transactions are not full payments',()=>{
  const b=budget(), t=tx('partial',25,'2026-12-15'), entry={...full(t,'2026-12-15'),complete:false};
  b.bankDecisions.push(entry);
  m.updateRecurringBillAmount(b,table(t),'internet',true);
  assert.equal(b.bills[0].amount,70);
  assert.equal(m.fullBillAmount(b,table(t),occurrence(b,'2026-12-15')),null);
  for(const extra of [{pending:true},{amount:-25},{currency:'CAD'},{account_id:'other'}]){
    const other={...t,...extra};b.bankDecisions=[full(other,'2026-12-15')];
    assert.equal(m.fullBillAmount(b,table(other),occurrence(b,'2026-12-15')),null);
  }
  b.bankDecisions=[full(t,'2026-12-15')];
  assert.equal(m.fullBillAmount(b,table({...t,amount:24}),occurrence(b,'2026-12-15')),null);
});
test('undo preserves a user-authored recurring amount changed after matching',()=>{
  const b=budget(), t=tx('dec',59,'2026-12-15');
  b.bankDecisions=[full(t,'2026-12-15')];
  m.updateRecurringBillAmount(b,table(t),'internet',true);
  b.bills[0].amount=77;
  b.bankDecisions.push({bankId:t.id,kind:'undo'});
  m.updateRecurringBillAmount(b,table(t),'internet');
  assert.equal(b.bills[0].amount,77);
});
test('remembered purchases are exact merchant/account scoped, posted debit only, and do not debit an estimate again',()=>{
  const b=budget(), first=tx('shop1',14,'2026-12-29',{merchant_name:'Grocery Store'});
  assert.equal(m.setPurchaseRule(b,first,true),true);
  b.bankDecisions=[{bankId:first.id,signature:m.signature(first),kind:'purchase',cash:'included'}];
  const future=tx('shop2',30,'2027-01-01',{merchant_name:'GROCERY STORE'});
  const different=tx('other',30,'2027-01-01',{merchant_name:'Grocery Store Cafe'});
  const pending={...future,id:'pending',pending:true}, refund={...future,id:'refund',amount:-30}, other={...future,id:'otherAcct',account_id:'savings'};
  const decisions=m.automaticMatches(b,[first,future,different,pending,refund,other]);
  assert.deepEqual(decisions.map(d=>[d.bankId,d.kind,d.cash]),[['shop2','purchase','included']]);
  b.bankDecisions.push(...decisions);
  assert.equal(m.transactionMatchesFilter(future,decisions[0],b,'review'),false);
  assert.equal(m.transactionMatchesFilter(future,decisions[0],b,'purchase'),true);
  assert.equal(m.cashEstimate(b,table(first,future)),200);
  assert.equal(m.setPurchaseRule(b,first,false),true);
  assert.equal(m.validDecision(decisions[0],future,b),false);
  assert.equal(m.transactionMatchesFilter(future,decisions[0],b,'review'),true);
  assert.equal(m.validDecision(b.bankDecisions[0],first,b),true);
});
test('explicit review overrides purchase rules and unique existing manual entries still match first',()=>{
  const b=budget(), t=tx('shop',20,'2027-01-01',{merchant_name:'Shop'});
  m.setPurchaseRule(b,t,true);
  b.manualTransactions.push({id:'manual',type:'expense',bankAccountId:'checking',amount:20,date:'2027-01-01',name:'Shop'});
  assert.equal(m.automaticMatches(b,[t])[0].kind,'manual');
  b.bankDecisions=[{bankId:t.id,kind:'undo'}];
  assert.deepEqual(m.automaticMatches(b,[t]),[]);
});
