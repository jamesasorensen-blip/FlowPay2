'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const scripts=[...fs.readFileSync('guest-demo.html','utf8').matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(x=>x[1]);
const core=scripts.find(x=>x.includes('const defaults='));
const run=(context,code)=>vm.runInContext(code,context);
function guest(){
 class FixedDate extends Date {constructor(...args){super(...(args.length?args:['2028-03-01T12:00:00Z']));}}
 const context=vm.createContext({window:{addEventListener(){},confirm:()=>true},document:{addEventListener(){}},structuredClone,Date:FixedDate,Intl});
 run(context,core);
 run(context,"effectiveBalance=()=>state.balance; selectedBankBalance=()=>null;");
 return context;
}

test('overdue installments including leap day reserve once and negative balances retain cent precision',()=>{
 const c=guest();
 run(c,`
 state.balance=-0.01;state.essentialSpending=2.03;state.pendingTransactions=1.01;state.emergencyBuffer=3.01;
 state.bills=[{id:'loan',frequency:'monthly',dueDate:'2027-12-31',amount:10.01},{id:'same',frequency:'monthly',dueDate:'2028-03-15',amount:9.99}];
 state.paidOccurrences=['loan|2027-12-31','loan|2028-01-31'];
 state.paychecks=[{date:'2028-03-02',status:'potential',amount:400},{date:'2028-03-05',status:'actual',amount:0},
 {date:'2028-03-07',status:'actual',amount:999,taxOnly:true},{date:'2028-03-15',status:'actual',amount:100}];
 `);
 const result=JSON.parse(run(c,`const original=JSON.stringify(state);const safe=safeBreakdown();const path=projected(day(),'2028-03-15');
 JSON.stringify({safe,path,unchanged:original===JSON.stringify(state),settled:safeBreakdown('2028-03-15',path.series.at(-1).balance,true)})`));
 assert.equal(result.safe.billTotal,20);
 assert.equal(result.safe.safe,-26.06);
 assert.equal(result.path.series[0].out,10.01);
 assert.equal(result.path.ins,100);
 assert.equal(result.path.outs,20);
 assert.equal(result.settled.safe,63.93);
 assert.ok(result.unchanged);
});

test('monthly bill due-day changes keep already paid cycles and avoid a second reservation',()=>{
 const c=guest();
 run(c,`state.bills=[{id:'card',frequency:'monthly',dueDate:'2028-01-15',amount:50}];
 state.paidOccurrences=['card|2028-01-31',{key:'card|2028-02-29'}];
 state.paychecks=[{status:'actual',date:'2028-03-20',amount:100}];`);
 assert.equal(run(c,'safeBreakdown().billTotal'),50);
 assert.equal(run(c,`isPaid(billsBetween('2028-02-15','2028-02-15')[0])`),true);
});

test('financial insight reconciliation reserves explicit paycheck links before legacy lookalikes',()=>{
 const c=vm.createContext({window:{},document:{addEventListener(){}}});
 run(c,scripts.find(x=>x.includes('function insightsRows')));
 const rows=JSON.parse(run(c,`JSON.stringify(window.flowpayGuestExpenseRows({
 paychecks:[{id:'p',name:'Employer',date:'2026-12-31',status:'received',amount:500}],
 manualTransactions:[
 {id:'distinct',name:'Employer',type:'income',date:'2026-12-31',amount:500},
 {id:'linked',name:'Employer',type:'income',date:'2026-12-31',amount:500,paycheckId:'p'},
 {id:'transfer',name:'Internal',type:'income',date:'2026-12-31',amount:100,isTransfer:true},
 {id:'payment',name:'Loan repayment',type:'expense',date:'2026-12-31',amount:90,principal:8000,interest:900,fees:100,source:'debt-payment'},
 {id:'refund',name:'Refund',type:'income',date:'2027-01-01',amount:10,expenseId:'payment',source:'returns-refund'}
 ]}))`));
 assert.deepEqual(rows.map(r=>[r.kind,r.cents]),[['income',50000],['income',50000],['expense',1000],['refund',1000]]);
});

test('existing paycheck deposits are matched by normalized label, exact cents and date',()=>{
 const c=guest();
 const result=run(c,`guestMatchingDeposit({manualTransactions:[
 {id:'transfer',name:'Salary',type:'income',date:'2028-03-01',amount:115.13,category:'Transfer'},
 {id:'different',name:'Salary',type:'income',date:'2028-03-01',amount:115.13,paycheckId:'other'},
 {id:'cash',name:'  SALARY ',type:'income',date:'2028-03-01',amount:115.13}
 ]},'Salary',115.13,'2028-03-01','expected').id`);
 assert.equal(result,'cash');
});

test('Safe to Spend and projected cash reserve only cumulative occurrence remainders',()=>{
 const c=guest();
 run(c,`
 state.balance=500;state.essentialSpending=0;state.pendingTransactions=0;state.emergencyBuffer=0;
 state.bills=[{id:'loan',frequency:'monthly',dueDate:'2028-02-28',amount:100}];
 state.paychecks=[{status:'actual',date:'2028-03-05',amount:100}];
 state.manualTransactions=[
  {id:'one',source:'debt-payment',billKey:'loan|2028-02-28',billAllocation:3000},
  {id:'two',source:'debt-payment',billKey:'loan|2028-02-29',billAllocation:2500},
  {id:'unallocated',source:'debt-payment',billKey:'',billAllocation:0}
 ];
 `);
 assert.equal(run(c,'safeBreakdown().billTotal'),45);
 assert.equal(run(c,"projected(day(),'2028-03-04').outs"),45);
 assert.equal(run(c,"state.manualTransactions.push({source:'debt-payment',billKey:'loan|2028-02-28',billAllocation:5000});safeBreakdown().safe"),500);
});

test('overdue expected income is excluded while the dashboard exposes reconciliation',()=>{
 const c=guest();
 run(c,"state.paychecks=[{id:'late',date:'2028-02-29',status:'actual',amount:800}];state.balance=90;");
 assert.equal(run(c,"projected(day(),'2028-03-10').ins"),0);
 assert.equal(run(c,"projected(day(),'2028-03-10').series.at(-1).balance"),90);
 assert.match(scripts.find(x=>x.includes('guest-pay-projection')),/Reconcile deposit/);
});

test('identical independently recorded income remains distinct until explicitly reconciled',()=>{
 const c=vm.createContext({window:{},document:{addEventListener(){}}});
 run(c,scripts.find(x=>x.includes('function insightsRows')));
 const rows=JSON.parse(run(c,`const common={name:'Employer',amount:25,date:'2026-12-01'};
 const data={paychecks:[{...common,id:'p',status:'received'}],manualTransactions:[{...common,id:'m',type:'income'}]};
 const first=window.flowpayGuestExpenseRows(data).length;
 data.manualTransactions[0].paycheckId='p';
 JSON.stringify([first,window.flowpayGuestExpenseRows(data).length]);`));
 assert.deepEqual(rows,[2,1]);
});

test('expected Safe to Spend uses projected obligations at payday and formats all three cent signs',()=>{
 const c=guest();
 run(c,`
 state.balance=10;state.essentialSpending=0;state.pendingTransactions=0;state.emergencyBuffer=0;
 state.bills=[{id:'b',frequency:'monthly',dueDate:'2028-03-15',amount:90}];
 state.paychecks=[{status:'actual',date:'2028-03-02',amount:50},{status:'potential',date:'2028-03-03',amount:999}];
 `);
 assert.equal(run(c,"safeBreakdown().safe"),10);
 const summary=JSON.parse(run(c,"JSON.stringify(guestExpectedCashSummary(day(),'2028-03-31'))"));
 assert.deepEqual(summary,{amount:-30,expected:50,potential:999,date:'2028-03-02'});
 assert.match(run(c,"guestExpectedCashClass(-30)"),/red/);
 assert.equal(run(c,"state.bills[0].amount=60;guestExpectedCashSummary(day(),'2028-03-31').amount"),0);
 assert.match(run(c,"guestExpectedCashClass(0)"),/slate/);
 assert.equal(run(c,"state.bills[0].amount=59.99;guestExpectedCashSummary(day(),'2028-03-31').amount"),.01);
 assert.match(run(c,"guestExpectedCashClass(.01)"),/emerald/);
 assert.equal(run(c,"state.paychecks=[];state.bills=[];state.balance=-.001;Object.is(guestExpectedCashSummary(day(),'2028-03-31').amount,-0)"),false);
});

test('monthly Safe to Spend excludes next month unless individually selected, without counting unreceived income',()=>{
 const c=guest();
 run(c,`state.balance=1000;state.essentialSpending=0;state.pendingTransactions=0;state.emergencyBuffer=0;
 state.bills=[{id:'current',frequency:'monthly',dueDate:'2028-03-15',endDate:'2028-03-15',amount:500},{id:'rent',frequency:'monthly',dueDate:'2028-04-01',amount:400},{id:'later',frequency:'monthly',dueDate:'2028-04-10',endDate:'2028-04-10',amount:80}];
 state.paychecks=[{date:'2028-04-15',status:'actual',amount:900}];state.includedNextMonthBillIds=[];`);
 assert.equal(run(c,'safeBreakdown().safe'),500);
 assert.equal(run(c,"state.includedNextMonthBillIds=['rent'];safeBreakdown().safe"),100);
 assert.equal(run(c,"state.paidOccurrences=['rent|2028-04-01'];safeBreakdown().safe"),500);
 assert.equal(run(c,"state.includedNextMonthBillIds=[];state.paychecks=[{date:'2028-03-10',status:'actual',amount:900}];safeBreakdown().safe"),1000);
 assert.equal(run(c,"state.paychecks=[];safeBreakdown('2028-03-20').safe"),500);
});
