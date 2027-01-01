'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const m=require('../scripts/private-banking-model.js');
const budget={bankAccountId:'checking',bills:[{id:'b1',name:'Internet',frequency:'monthly'},{id:'b2',name:'One-off',frequency:'once'}]};
const tx=(name,amount=10,extra={})=>({id:'t1',account_id:'checking',currency:'USD',amount,transaction_date:'2027-01-01',merchant_name:name,description:'',pending:false,...extra});
const matches=(t,filter,query='',entry)=>m.transactionMatchesFilter(t,entry,budget,filter,query);
test('direction and type filters use bank signs, with explicit descriptions',()=>{
  assert(matches(tx('ATM CASH DEPOSIT',-50),'deposit'));
  assert(matches(tx('ATM CASH DEPOSIT',-50),'cash'));
  assert(!matches(tx('ATM CASH DEPOSIT',50),'cash'));
  assert(matches(tx('Mobile Check Deposit',-50),'mobile'));
  assert(matches(tx('Payment reversal',-5),'reversed'));
  assert(matches(tx('Zelle from friend',-5),'zelle'));
  assert(matches(tx('VENMO payment',5),'venmo'));
  assert(matches(tx('Debit purchase',5),'withdrawal'));
  assert(!matches(tx('Deposit insurance',-5),'cash'));
  assert(!matches(tx('Mobile phone',5),'mobile'));
});
test('recurring filter requires a valid bill match, not merely a merchant',()=>{
  const t=tx('Internet');
  const e={kind:'bill',target:'b1|2027-01',signature:m.signature(t)};
  assert(matches(t,'recurring','internet',e));
  assert(!matches(t,'recurring','',{...e,target:'b2|2027-01'}));
  assert(!matches(t,'recurring','',{...e,signature:'old'}));
  assert(!matches(t,'recurring'));
});
test('search and review compose; pending, foreign currency, other accounts excluded from review',()=>{
  assert(matches(tx('Internet'),'review','internet 2027'));
  assert(!matches(tx('Internet'),'review','phone'));
  assert(!matches(tx('Internet',10,{pending:true}),'review'));
  assert(!matches(tx('Internet',10,{account_id:'other'}),'review'));
  assert(!matches(tx('Internet',10,{currency:'CAD'}),'review'));
  const t=tx('Internet');assert(!matches(t,'review','',{kind:'separate',signature:m.signature(t)}));
});
