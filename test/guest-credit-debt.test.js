'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const source=name=>fs.readFileSync(path.join(__dirname,'..','scripts',name),'utf8');
const {mergeConnectedCards,simulate,monthDate,utilization,scoreChange,worth,postDebtTransaction,markCardReceipt}=
  vm.runInNewContext('(()=>{'+source('guest-debt-model.txt')+
    '; return {mergeConnectedCards,simulate,monthDate,utilization,scoreChange,worth,postDebtTransaction,markCardReceipt};})()', {structuredClone,crypto:require("node:crypto")});
const insightsRuntime=source('guest-financial-insights.txt').split("  document.addEventListener('DOMContentLoaded'")[0];
const {insightsRows}=vm.runInNewContext(insightsRuntime+'return {insightsRows};})()');
const loan={type:'Auto loan',apr:0,balance:12000,payment:3000,frequency:'Monthly'};

test('zero-interest payoff and monthly date anchors',()=>{
  const plan=simulate([loan],'2028-01-31',1000,'snowball');
  assert.equal(plan.payoff,'2028-04-30');
  assert.equal(plan.rows[0].date,'2028-02-29');
  assert.equal(plan.interest,0);
  assert.equal(monthDate('2028-02-01',-1),'2028-01-01');
});

test('insufficient and unknown payments, and promotional rate transition',()=>{
  const bad=simulate([{...loan,apr:2400,payment:100}],'2026-04-01',0,'avalanche',12);
  assert.equal(bad.payoff,null);
  assert.ok(bad.rows.at(-1).balance > loan.balance);
  assert.equal(simulate([{...loan,apr:null}],'2026-04-01',0,'snowball'),null);
  assert.equal(simulate([{...loan,payment:null}],'2026-04-01',0,'snowball'),null);
  const promo=simulate([{...loan,apr:2400,promo:0,promoEnd:'2026-05-01'}],'2026-04-01',0,'snowball');
  assert.equal(promo.rows[0].interest,0);
  assert.equal(promo.rows[1].interest,180);
});

test('snowball, avalanche and custom choose different eligible debts',()=>{
  const high={...loan,balance:50000,apr:2900,payment:2000,priority:2};
  const small={...loan,balance:10000,apr:850,payment:1500,priority:1};
  const start='2026-05-01';
  const snow=simulate([high,small],start,2500,'snowball');
  const avalanche=simulate([high,small],start,2500,'avalanche');
  const custom=simulate([high,small],start,2500,'custom');
  assert.ok(avalanche.interest<snow.interest);
  assert.equal(custom.interest,snow.interest);
});

test('utilization uses credit limit weights and net worth excludes available credit',()=>{
  const accounts=[{type:'Credit card',balance:40000,limit:100000},{type:'Credit card',balance:50000,limit:400000},loan];
  assert.equal(utilization(accounts),0.18);
  assert.deepEqual({...worth({accounts,assets:[{value:800000}]},-10000)},
    {assets:800000,liabilities:112000,net:688000});
});

test('score comparisons require matching bureau and model version',()=>{
  const item={bureau:'Experian',model:'FICO 8',date:'2026-05-01',score:720};
  const records=[{...item,bureau:'Equifax',date:'2026-04-01',score:690},{...item,model:'FICO 9',date:'2026-04-02',score:700}];
  assert.equal(scoreChange(records,item),null);
  assert.equal(scoreChange([...records,{...item,model:'fico 8',date:'2026-03-01',score:710}],item),10);
});

test('posting is immutable, full payment reduces balance once, and only interest and fees become expenses',()=>{
  const budget={balance:200,bills:[],manualTransactions:[],paidOccurrences:[]};
  const old=JSON.stringify(budget);
  const purchase={id:'purchase',type:'expense',source:'debt-card-purchase',name:'Groceries',date:'2026-05-01',amount:40};
  const payment={id:'payment',type:'expense',source:'debt-payment',date:'2026-05-02',amount:45,principal:4000,interest:400,fees:100};
  const refund={id:'refund',type:'income',source:'returns-refund',date:'2026-05-03',amount:10,expenseId:'purchase'};
  const charged=postDebtTransaction(budget,purchase,0);
  const paid=postDebtTransaction(charged,payment,-4500,'linked|min');
  const credited=postDebtTransaction(paid,refund,0);
  assert.equal(credited.balance,155);
  assert.equal(postDebtTransaction(paid,payment,-4500),null);
  assert.throws(()=>postDebtTransaction(paid,{...payment,id:'another'},-4500,'linked|min'),/already paid/);
  assert.equal(JSON.stringify(budget),old);
  const rows=insightsRows(credited);
  assert.equal(rows.filter(row=>row.kind==='income').length,0);
  assert.equal(rows.reduce((sum,row)=>sum+row.cents,0),3500);
});

test('card refunds in excess of the balance become a non-cash card credit',()=>{
  const credit={type:'Credit card',balance:-1200,limit:100000,payment:0,apr:0,frequency:'Monthly'};
  assert.equal(utilization([credit]),0);
  assert.deepEqual({...worth({accounts:[credit],assets:[]},10000)},
    {assets:11200,liabilities:0,net:11200});
  assert.equal(simulate([credit],'2026-05-01',0,'avalanche').rows.length,0);
});

test('partial allocation posts only once and tolerates cumulative installments without a paid flag',()=>{
 const budget={balance:100,manualTransactions:[],paidOccurrences:[]};
 const first={id:'payment-1',source:'debt-payment',billKey:'bill|2026-12-01',billAllocation:2500};
 const final={...first,id:'payment-2',billAllocation:1500};
 const partial=postDebtTransaction(budget,first,-2500,first.billKey);
 const combined=postDebtTransaction(partial,final,-2000,final.billKey);
 assert.equal(combined.balance,55);
 assert.equal(combined.paidOccurrences.length,0);
 assert.equal(postDebtTransaction(combined,final,-2000,final.billKey),null);
});

test('card refunds mark only the applied receipt and preserve the return workflow for partial refunds',()=>{
 const book={purchases:[{id:'purchase',returns:[{status:'Refund processing',receipts:[{id:'one'},{id:'two'}]}]}]};
 const marked=markCardReceipt(book,'purchase','one','card');
 assert.equal(marked.purchases[0].returns[0].status,'Refund processing');
 assert.equal(marked.purchases[0].returns[0].receipts[0].cardAccount,'card');
 assert.equal(marked.purchases[0].returns[0].receipts[0].recorded,true);
 assert.equal(marked.purchases[0].returns[0].receipts[1].recorded,undefined);
 assert.equal(book.purchases[0].returns[0].receipts[0].recorded,undefined);
});

test('connected cards use stored current balances and retain manual details on refresh',()=>{
  const today='2026-12-13';
  const first={id:'first',name:'Rewards',institution_name:'Example Bank',mask:'0123',
    current_balance:177.32,available_balance:822.68,balance_updated_at:'2026-12-12 12:00:00'};
  const second={...first,id:'second',current_balance:-10};
  const manual={id:'manual',name:'Manual record',balance:2500};
  const records=mergeConnectedCards([manual],[first,second,{id:'unknown',current_balance:null}],today);
  assert.equal(records.length,3);
  assert.equal(records[0],manual);
  const tracked=records[1];
  assert.equal(tracked.balance,17732);
  assert.equal(tracked.lastFour,'0123');
  assert.equal(tracked.issuer,'Example Bank');
  assert.equal(tracked.limit,undefined);
  assert.equal(records[2].balance,-1000);
  assert.equal(mergeConnectedCards(records,[first,second],today),records);
  tracked.apr=1700;
  tracked.billId='linked-bill';
  const newer={...first,current_balance:150,balance_updated_at:'2026-12-13 12:00:00'};
  const updated=mergeConnectedCards(records,[newer],today);
  assert.equal(updated[1].id,tracked.id);
  assert.equal(updated[1].balance,15000);
  assert.equal(updated[1].apr,1700);
  assert.equal(updated[1].billId,'linked-bill');
  assert.equal(updated[1].history.length,2);
  assert.equal(mergeConnectedCards(updated,[first],today),updated);
});
const payoffUtilities=vm.runInNewContext('(()=>{'+source('guest-debt-model.txt')+
  ';return {debtPayoff,debtProgress,debtBrand,debtGradient,debtLogo,debtAnnualFee};})()');

test('single-account payoff amortizes contractual frequency and a partial final payment',()=>{
  const {debtPayoff}=payoffUtilities;
  const a={type:'Personal loan',balance:95291,original:100000,apr:2227,payment:2777,frequency:'Monthly',due:'2027-01-10'};
  const original=JSON.stringify(a), estimate=debtPayoff(a,'2026-12-16');
  // Independent amortization benchmark from the closed-form fixed-rate balance formula.
  const r=.2227/12, n=Math.ceil(-Math.log(1-952.91*r/27.77)/Math.log(1+r));
  const beforeFinal=952.91*(1+r)**(n-1)-27.77*((1+r)**(n-1)-1)/r;
  const expectedTotal=27.77*(n-1)+beforeFinal*(1+r);
  assert.equal(estimate.payments,n);
  assert.ok(Math.abs(estimate.total/100-expectedTotal)<.1);
  assert.equal(estimate.interest,estimate.total-a.balance);
  assert.equal(estimate.payoff,'2031-08-10');
  assert.equal(estimate.approximate,true);
  assert.ok(debtPayoff(a,'2026-12-16',{extra:2000,oneTime:10000}).interest<estimate.interest);
  assert.equal(JSON.stringify(a),original);
  const zero=debtPayoff({...a,frequency:'Weekly',apr:0,contractRate:0,balance:10100,payment:5000},'2026-12-16');
  assert.equal(zero.payments,3);
  assert.equal(zero.total,10100);
  assert.equal(zero.interest,0);
  assert.equal(zero.payoff,'2027-01-24');
  assert.match(debtPayoff({...a,payment:100},'2026-12-16').reason,/cover/);
  assert.match(debtPayoff({...a,apr:null},'2026-12-16').reason,/rate/);
  assert.match(debtPayoff({...a,balance:110000},'2026-12-16').reason,/Confirm the remaining principal/);
  assert.match(debtPayoff({...a,balanceBasis:'scheduled'},'2026-12-16').reason,/Confirm the remaining principal/);
});

test('debt branding distinguishes providers, validates appearance input, and preserves unknown fees',()=>{
  const {debtBrand,debtGradient,debtLogo,debtAnnualFee,debtProgress}=payoffUtilities;
  const a={name:'Amazon Electric Scooter',issuer:'Affirm',type:'Installment plan',balance:115,original:100};
  assert.equal(debtBrand(a).name,'Amazon');
  assert.equal(debtBrand(a,'lender').name,'Affirm');
  assert.equal(debtBrand({name:'Small lender',type:'Auto loan'}).logo,undefined);
  assert.deepEqual(debtGradient(a,{mode:'automatic'}),debtGradient(a));
  const saved=JSON.parse(JSON.stringify({mode:'custom',left:'#ffffff',right:'#ffffff',direction:'diagonal'}));
  const custom=debtGradient(a,saved);
  assert.equal(custom.angle,125);
  assert.notEqual(custom.right,'#ffffff');
  assert.equal(debtGradient(a,{mode:'custom',right:'url(https://example.test)'}).right,debtGradient(a).right);
  assert.equal(debtLogo('data:image/svg+xml;base64,PHN2Zz4='),false);
  assert.equal(debtAnnualFee({annual:null},String),'Unknown');
  assert.equal(debtAnnualFee({annual:0},String),'N/A');
  assert.equal(debtAnnualFee({annual:9500},v=>'$'+v/100),'$95/year');
  assert.equal(debtProgress({type:'Credit card',limit:1000,balance:1005}).ratio,1.005);
  assert.equal(debtProgress({type:'Auto loan',balance:1000}).ratio,null);
  assert.equal(debtProgress(a).ratio,-.15);
});
