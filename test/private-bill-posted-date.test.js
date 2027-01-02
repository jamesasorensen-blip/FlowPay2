'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const m=require('../scripts/private-banking-model.js');
const b=()=>({balance:200,bankAccountId:'checking',bills:[{id:'internet',name:'Internet',frequency:'monthly',dueDate:'2026-11-20',amount:60}],bankDecisions:[],manualTransactions:[]});
const tx=(id,date,amount,extra={})=>({id,transaction_date:date,amount,account_id:'checking',currency:'USD',pending:false,merchant_name:'Internet',description:'Internet autopay',...extra});
const map=(...rows)=>new Map(rows.map(t=>[t.id,t]));
const match=(t,date,extra={})=>({bankId:t.id,kind:'bill',target:'internet|'+date,complete:true,amount:t.amount,cash:'included',signature:m.signature(t),at:'2027-01-02T15:00:00Z',...extra});
const occ=(budget,date)=>({bill:budget.bills[0],date,key:'internet|'+date});
const append=(budget,entries,banks)=>{
  budget.bankDecisions.push(...entries);
  for(const id of new Set(entries.filter(e=>e.kind==='bill'&&e.complete).map(e=>m.billId(e.target))))m.updateRecurringBillAmount(budget,banks,id,true);
};
test('posted December or older monthly payments cannot select or pay a January occurrence',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',45), nov=tx('nov','2026-11-30',43);
  assert.deepEqual(m.postedBillOccurrences(budget.bills[0],dec.transaction_date).map(o=>o.key),['internet|2026-12-20']);
  assert.deepEqual(m.postedBillOccurrences(budget.bills[0],nov.transaction_date).map(o=>o.key),['internet|2026-11-20']);
  assert(!m.validDecision(match(dec,'2027-01-20'),dec,budget));
  assert(m.validDecision(match(dec,'2026-12-20'),dec,budget));
  assert.deepEqual(m.postedMonthRange('2028-02-29'),{start:'2028-02-01',end:'2028-02-29'});
  assert.equal(m.postedMonthRange('2027-02-29'),null);
  const leap={...budget.bills[0],dueDate:'2027-01-31'};
  assert.equal(m.preferredPostedOccurrence(leap,'2028-02-28').date,'2028-02-29');
  const weekly={...budget.bills[0],frequency:'weekly',dueDate:'2026-12-05'};
  assert.equal(m.preferredPostedOccurrence(weekly,'2026-12-31').date,'2026-12-26');
  assert(m.postedBillOccurrences(weekly,'2026-12-31').every(o=>o.date.startsWith('2026-12')));
});
test('an existing wrongly selected January match is corrected to December without replaying its cash effect',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',51), banks=map(dec);
  const original=match(dec,'2027-01-20',{cash:'apply',at:'2027-01-01T09:00:00Z'});
  budget.bankDecisions=[original];
  budget.manualBalanceAt='2027-01-01T12:00:00Z';
  const corrected=m.automaticMatches(budget,[dec]);
  assert.equal(corrected.length,1);assert.equal(corrected[0].target,'internet|2026-12-20');
  assert.equal(corrected[0].correctedFrom,'internet|2027-01-20');
  assert.equal(corrected[0].cashAt,original.at);
  append(budget,corrected.map(e=>({...e,at:'2027-01-03T12:00:00Z'})),banks);
  assert.equal(m.fullBillAmount(budget,banks,occ(budget,'2026-12-20')),51);
  assert.equal(m.fullBillAmount(budget,banks,occ(budget,'2027-01-20')),null);
  assert.equal(m.cashEstimate(budget,banks),200);
  assert.equal(budget.bills[0].amount,51);
});
test('a pre-schedule payment can be linked as historical on its posting date without creating arrears',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',45), banks=map(dec);
  budget.bills[0].dueDate='2027-01-20';
  const historical=m.preferredPostedOccurrence(budget.bills[0],dec.transaction_date);
  assert.equal(historical.key,'internet|2026-12-31');assert.equal(historical.historical,true);
  budget.bankDecisions=[match(dec,'2027-01-20')];
  const correction=m.automaticMatches(budget,[dec]);assert.equal(correction[0].historical,true);
  append(budget,correction,banks);
  assert.equal(budget.bills[0].dueDate,'2027-01-20');
  assert.equal(budget.bills[0].amount,45);
  assert.equal(m.fullBillAmount(budget,banks,occ(budget,'2027-01-20')),null);
  assert.equal(m.historicalBillOccurrences(budget,banks,budget.bills[0],'2026-12-01','2026-12-31')[0].key,'internet|2026-12-31');
  assert.equal(m.historicalBillOccurrences(budget,banks,budget.bills[0],'2027-01-01','2027-01-31').length,0);
});
test('confirmed merchant matches learn variable future posted amounts, one payment per cycle, and persist the latest value',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',50), jan=tx('jan','2027-01-02',73.25), feb=tx('feb','2027-02-20',64.4);
  append(budget,[match(dec,'2026-12-20')],map(dec));
  let changes=m.automaticMatches(budget,[dec,jan]);
  assert.equal(changes.length,1);assert.equal(changes[0].bankId,'jan');assert.equal(changes[0].target,'internet|2027-01-20');assert.equal(changes[0].automatic,true);
  append(budget,changes,map(dec,jan));
  assert.equal(budget.bills[0].amount,73.25);
  assert.deepEqual(m.automaticMatches(budget,[dec,jan]),[]);
  assert.equal(m.fullBillAmount(budget,map(dec,jan),occ(budget,'2026-12-20')),50);
  assert.equal(m.fullBillAmount(budget,map(dec,jan),occ(budget,'2027-01-20')),73.25);
  changes=m.automaticMatches(budget,[dec,jan,feb]);assert.equal(changes[0].target,'internet|2027-02-20');
  append(budget,changes,map(dec,jan,feb));assert.equal(budget.bills[0].amount,64.4);
  const duplicate=tx('dup','2027-02-22',100);
  assert.deepEqual(m.automaticMatches(budget,[dec,jan,feb,duplicate]),[]);
  assert.equal(m.cashEstimate(budget,map(dec,jan,feb)),200);
});
test('ambiguous monthly debits, pending transactions, debt reversals, wrong accounts and explicit overrides need review',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',50), jan=tx('jan','2027-01-20',80), other=tx('other','2027-01-21',95);
  budget.bankDecisions=[match(dec,'2026-12-20')];
  assert.deepEqual(m.automaticMatches(budget,[dec,jan,other]),[]);
  for(const bad of [{pending:true},{amount:-80},{account_id:'other'},{currency:'CAD'},{merchant_name:'Different merchant'},{description:'Payment reversal'}]){
    assert.deepEqual(m.automaticMatches(budget,[dec,{...jan,...bad}]),[]);
  }
  assert.deepEqual(m.automaticMatches(budget,[dec,tx('old','2026-11-30',45)]),[]);
  budget.bankAutoBillMatchingDisabled=['internet'];
  assert.deepEqual(m.automaticMatches(budget,[dec,jan]),[]);
  budget.bankAutoBillMatchingDisabled=[];
  budget.bankDecisions.push({bankId:'jan',kind:'undo'});
  assert.deepEqual(m.automaticMatches(budget,[dec,jan]),[]);
});
test('a merchant also remembered as purchases or associated with multiple bill schedules is not guessed',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',50), jan=tx('jan','2027-01-20',80);
  budget.bankDecisions=[match(dec,'2026-12-20')];
  m.setPurchaseRule(budget,dec,true);
  assert.deepEqual(m.automaticMatches(budget,[dec,jan]),[]);
  m.setPurchaseRule(budget,dec,false);
  budget.bills.push({...budget.bills[0],id:'another',name:'Another subscription'});
  const seed2=tx('second','2026-12-28',25);
  budget.bankDecisions.push({...match(seed2,'2026-12-20'),target:'another|2026-12-20'});
  assert.deepEqual(m.automaticMatches(budget,[dec,seed2,jan]),[]);
});
test('a corrected posted amount updates the same occurrence and a late historical import never replaces a newer estimate',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',50), jan=tx('jan','2027-01-02',70);
  append(budget,[match(dec,'2026-12-20'),match(jan,'2027-01-20')],map(dec,jan));
  const revised={...jan,amount:74};
  const changes=m.automaticMatches(budget,[dec,revised]);
  assert.equal(changes.length,1);assert.equal(changes[0].target,'internet|2027-01-20');assert.equal(changes[0].amount,74);
  append(budget,changes,map(dec,revised));assert.equal(budget.bills[0].amount,74);
  const old=tx('old','2026-11-20',40);
  append(budget,[match(old,'2026-11-20')],map(old,dec)); // newer source not loaded
  assert.equal(budget.bills[0].amount,74);
  assert.equal(budget.bills[0].bankAmountSource.postedDate,'2027-01-02');
});
test('purchase/manual linking stays independent of bill rules and legacy confirmed bill matches can learn',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',60), jan=tx('jan','2027-01-20',65);
  const original=match(dec,'2026-12-20');delete original.complete;
  budget.bankDecisions=[original];
  assert.equal(m.automaticMatches(budget,[dec,jan])[0].kind,'bill');
  budget.manualTransactions=[{id:'manual',name:'Internet',date:'2027-01-20',type:'expense',amount:65,bankAccountId:'checking'}];
  assert.equal(m.automaticMatches(budget,[dec,jan])[0].kind,'manual');
});

test('a legacy confirmed match continues to recognize new months after the first variable amount',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',60), jan=tx('jan','2027-01-20',75), feb=tx('feb','2027-02-20',90);
  const seed=match(dec,'2026-12-20');delete seed.complete;
  budget.bankDecisions=[seed];
  append(budget,m.automaticMatches(budget,[dec,jan]),map(dec,jan));
  assert.equal(budget.bills[0].amount,75);
  const next=m.automaticMatches(budget,[dec,jan,feb]);
  assert.equal(next.length,1);assert.equal(next[0].bankId,'feb');
  append(budget,next,map(dec,jan,feb));assert.equal(budget.bills[0].amount,90);
});
test('individual purchases at a mixed-use merchant block ambiguous bill matching without blocking distinct recurring descriptions',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',60), jan=tx('jan','2027-01-20',75);
  const purchase=tx('purchase','2026-12-20',12);
  budget.bankDecisions=[match(dec,'2026-12-20'),{bankId:purchase.id,kind:'purchase',signature:m.signature(purchase)}];
  assert.deepEqual(m.automaticMatches(budget,[dec,purchase,jan]),[]);
  purchase.description='Internet equipment shop';
  budget.bankDecisions[1].signature=m.signature(purchase);
  assert.equal(m.automaticMatches(budget,[dec,purchase,jan])[0].kind,'bill');
});
test('an unchanged posted transaction without a merchant label can still repair its explicitly selected wrong month',()=>{
  const budget=b(), dec=tx('dec','2026-12-31',50,{merchant_name:null,description:null});
  budget.bankDecisions=[match(dec,'2027-01-20')];
  assert.equal(m.automaticMatches(budget,[dec])[0].target,'internet|2026-12-20');
});
