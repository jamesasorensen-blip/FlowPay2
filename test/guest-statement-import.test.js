'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const read=name=>readFileSync('scripts/'+name+'.txt','utf8');
const source=read('guest-statement-model');
const model=vm.runInNewContext(source+'\nguestStatements');

test('imports signed and separate-column bank CSV, handles quoted data and rejects invalid dates',()=>{
 const first=model.open('Posted Date,Description,Amount\r\n12/01/2026,"ACME, INC PAYROLL","1,250.00"\r\n12/02/26,ZELLE from Casey,30\r\n12/03/26,Online Purchase,-42.15\r\n02/30/26,Invalid,-10');
 const {valid,rejected}=model.parse(first,first.mapping,'2026-12-13');
 assert.deepEqual(Array.from(valid,row=>row.kind),['payroll','p2p','online']);
 assert.deepEqual(Array.from(valid,row=>row.signedCents),[125000,3000,-4215]);
 assert.equal(valid[0].employer,'ACME, INC');
 assert.equal(rejected.length,1);
 const second=model.open('Date;Memo;Credit;Debit\n2026-12-05;"Utility";;45\n2026-12-06;Deposit;500;');
 assert.deepEqual(Array.from(model.parse(second,second.mapping,'2026-12-13').valid,row=>row.kind),['bill','deposit']);
});

test('generic deposits are not payroll and transfer and purchase suggestions can be corrected',()=>{
 assert.equal(model.classify('DIRECT DEPOSIT','',true).kind,'deposit');
 assert.equal(model.classify('VENMO PAYROLL MEMO','',true).kind,'p2p');
 assert.equal(model.classify('TRANSFER TO SAVINGS','',false).kind,'transfer');
 assert.equal(model.classify('POS PURCHASE','',false).kind,'store');
 const row={id:'sample',date:'2026-12-06',description:'DIRECT DEPOSIT',signedCents:50000,kind:'deposit',employer:''};
 assert.equal(model.objectIsValid({...row,kind:'bill'}),false);
 assert.equal(model.objectIsValid({...row,kind:'payroll',employer:'Sample employer'}),true);
 assert.equal(model.duplicate(row,{statementTransactions:[row]}),true);
});

test('statement imports feed both reports without fabricating tax data or including internal transfers',()=>{
 const context=vm.createContext({window:{}});
 const tax=read('guest-tax-center').split("document.addEventListener('DOMContentLoaded'")[0];
 const insights=read('guest-financial-insights').split("  document.addEventListener('DOMContentLoaded'")[0]+'})();';
 vm.runInContext([source,tax,insights].join('\n'),context);
 const records=[
  {id:'1',date:'2026-12-01',description:'Payroll',signedCents:65000,kind:'payroll',employer:'Acme'},
  {id:'2',date:'2026-12-02',description:'Venmo',signedCents:3000,kind:'p2p',employer:''},
  {id:'3',date:'2026-12-03',description:'Internal transfer',signedCents:12000,kind:'transfer',employer:''}
 ];
 context.budget={balance:999,statementTransactions:records};
 const output=vm.runInContext('({insights:window.flowpayGuestExpenseRows(budget),tax:guestTaxTotals(guestTaxRecords(budget),"2026","","2026-12-13")})',context);
 assert.equal(output.insights.length,2);
 assert.equal(output.insights[0].employer,'Acme');
 assert.equal(output.tax.net,65000);
 assert.equal(output.tax.complete,0);
 assert.equal(context.budget.balance,999);
 assert.equal(context.budget.paychecks,undefined);
});
