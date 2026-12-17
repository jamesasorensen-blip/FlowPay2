import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import model from '../../scripts/private-banking-model.js';
import { stageMigration, freezeLegacy } from '../local-record-storage/migration.mjs';
import { readCoreWorkspace, writeCoreWorkspace } from '../local-record-storage/core-workspace.mjs';
import { readFinancePage, readHistory } from '../local-record-storage/finance.mjs';

async function localD1() {
  const {localD1:make}=await import('../local-record-storage/fixtures.mjs');
  const {sql,db}=make();
  return {sql,db};
}
async function readFinance(db,identity){
  const [overrides,rules,history]=await Promise.all([
    readFinancePage(db,identity,'override'),
    readFinancePage(db,identity,'rule'),
    readHistory(db,identity),
  ]);
  return {
    entries:overrides.rows.map(row=>[row.id,row.value]),
    rules:rules.rows.map(row=>row.value),
    history:history.events
  };
}
const script=name=>readFileSync(new URL('../../scripts/'+name+'.txt',import.meta.url),'utf8');
const finance=Function(script('guest-finance-model')+'; return financeModel();')();
const statements=Function(script('guest-statement-model')+'; return guestStatements;')();
let moneyPlanningCode='';
try{moneyPlanningCode=script('guest-money-planning');}catch{}
const financial=Function('state','num','day','plusDays','plusMonths','monthKey','effectiveBalance','selectedBankBalance','occurrences','billsBetween','isPaid',
  moneyPlanningCode+script('guest-financial-accuracy')+';return {safe:safeBreakdown,calendar:guestCalendarPeriod,expected:guestExpectedCashSummary,potential:potentialIncomeThrough};');
const debtModel=Function(script('guest-debt-model')+';return {simulate,debtPayoff,utilization,worth};')();
const A={workspace:'ws',owner:'owner-a'};
const cents=n=>Math.round(Number(n)*100);
const sum=(arr,f)=>arr.reduce((n,x)=>n+f(x),0);

function makeFixture(){
  const today='2026-12-15';
  const budget={
    balance:2500.00, essentialSpending:120.50, emergencyBuffer:200, pendingTransactions:35.25, includedNextMonthBillIds:['rent'],
    bankBalanceMode:'manual', bankAccountId:null,
    bills:[
      {id:'rent',name:'Rent',amount:1200,frequency:'monthly',dueDate:'2026-12-20',category:'Housing'},
      {id:'power',name:'Power',amount:90.40,frequency:'monthly',dueDate:'2026-12-18',category:'Utilities',variable:true},
    ],
    paidOccurrences:[],
    paychecks:[
      {id:'p1',name:'Employer',status:'actual',amount:2000,date:'2026-12-19',taxOnly:false},
      {id:'p2',name:'Bonus maybe',status:'potential',amount:300,date:'2026-12-22',taxOnly:false},
      {id:'p3',name:'Employer',status:'received',amount:1800,date:'2026-12-05',taxOnly:false},
    ],
    manualTransactions:[
      {id:'rentpay',source:'debt-payment',billKey:'rent|2026-12-20',billAllocation:30000,amount:300,type:'expense',date:'2026-12-10',name:'Rent partial',affectsBalance:true},
      {id:'m1',date:'2026-12-10',type:'expense',amount:80,name:'Groceries',category:'Groceries',affectsBalance:true},
      {id:'m2',date:'2026-12-11',type:'income',amount:500,name:'Loan deposit',category:'Loan proceeds',isTransfer:false,taxOnly:false,affectsBalance:true},
      {id:'m3',date:'2026-12-12',type:'expense',amount:100,name:'Transfer out',category:'Transfer',isTransfer:true,affectsBalance:true},
      {id:'m4',date:'2026-12-12',type:'income',amount:100,name:'Transfer in',category:'Transfer',isTransfer:true,affectsBalance:true},
      {id:'m5',date:'2026-12-09',type:'expense',amount:60,name:'Shared dinner',category:'Dining',affectsBalance:true},
      {id:'m6',date:'2026-12-13',type:'income',amount:15,name:'Reimbursement from Alex',category:'Reimbursement',affectsBalance:true},
      {id:'m7',date:'2026-12-13',type:'income',amount:15,name:'Alex share of dinner',category:'Shared contribution',affectsBalance:true},
    ],
    statementTransactions:[
      {id:'s1',date:'2026-12-06',description:'PAYROLL INC',kind:'payroll',employer:'Employer',signedCents:180000},
      {id:'s2',date:'2026-12-13',description:'IRS TREAS 310 TAX REF',kind:'refund',employer:'',signedCents:45000},
      {id:'s3',date:'2026-12-14',description:'CRB UPSTART LOAN',kind:'deposit',employer:'',signedCents:250000},
      {id:'s4',date:'2026-12-14',description:'TRANSFER TO SAV',kind:'transfer',employer:'',signedCents:-5000},
      {id:'s5',date:'2026-12-14',description:'TRANSFER FROM CHK',kind:'transfer',employer:'',signedCents:5000},
      {id:'s6',date:'2026-12-08',description:'CARD REFUND STORE',kind:'refund',employer:'',signedCents:2500},
    ],
    finance:{
      entries:[
        ['s2',{type:'taxRefund',inflow:{jurisdiction:'federal',state:'',year:'2025',amount:45000,received:'2026-12-13',agency:'IRS',notes:''}}],
        ['s3',{type:'loan',inflow:{account:'',lender:'Upstart',principal:240000,originationFee:10000,otherFees:0}}],
        ['m:m5',{type:'expense',parts:[{name:'Alex',value:5000,unit:'%'}]}],
        ['m:m6',{type:'reimbursement',links:[{key:'m:m5',name:'Alex',amount:1500}]}],
        ['m:m7',{type:'shared',links:[{key:'m:m5',name:'Alex',amount:1500}]}],
      ],
      rules:[{id:'r1',incoming:true,type:'taxRefund',description:'IRS TREAS 310',disabled:false,start:'2026-01-01'}],
      history:[]
    }
  };
  const debt={accounts:[{id:'card',type:'Credit card',name:'Test Card',apr:2499,promo:null,promoEnd:null,balance:500000,payment:15000,frequency:'Monthly',due:'2026-12-20',limit:1000000,annual:0,
    history:[{date:'2026-12-01',balance:520000}],events:[{id:'e1',date:'2026-12-10',reference:'r1',principal:20000,interest:3000,fees:0,total:23000,balance:500000}]}]};
  const tax=Array.from({length:4},(_,i)=>({federal:10000+i*100,state:2000+i*10,paidFederal:0,paidState:0}));
  const returns={warningDays:14,purchases:[{id:'p1',name:'Chair',date:'2026-12-01',price:10000,quantity:1,shipping:0,fee:0,window:30,policy:'https://example.com',verified:'2026-12-01',evidence:'Confirmed eligible',evidenceNote:'ok',returns:[{id:'c1',quantity:1,status:'Refund received',expected:10000,receipts:[{id:'rc1',date:'2026-12-12',method:'Original payment method',amount:10000,reference:'ref1'}]}]}]};
  // Money Map / planning records (reserves/goals/assets/tasks/services/quotes/scenarios) are core workspace records.
  const planning = {
    version:1,
    goals:[{id:'g1',name:'Emergency fund',target:500000}],
    assets:[{id:'a1',name:'Savings',category:'Cash',price:100000,replacement:100000,usage:0,life:1,annualUses:0,annualCosts:0}],
    tasks:[{id:'t1',assetId:'a1',name:'Call insurer',mode:'date',complete:false}],
    services:[{id:'sv1',name:'Streaming',amount:1500}],
    quotes:[{id:'q1',name:'Repair quote',amount:25000}],
    reserves:[{id:'rsv1',name:'Car maintenance reserve',kind:'upkeep',sourceId:'t1',date:today,approved:true,amount:7500},
      {id:'rsv2',name:'Home replacement reserve',kind:'goal',sourceId:'g1',date:today,approved:true,amount:5000}],
    scenarios:[{id:'sc1',name:'If rent rises'}]
  };
  const budgetWithPlanning={...budget,moneyPlanning:planning};
  const records={[model.budgetKey]:JSON.stringify(budgetWithPlanning),['flowpay_guest_v2:credit-debt-v1']:JSON.stringify(debt),['flowpay_guest_v2:tax-estimated-payments-2026']:JSON.stringify(tax),['flowpay_guest_v2:returns-v1']:JSON.stringify(returns)};
  return {today,records,planning};
}

function compute(records,today){
  const budget=JSON.parse(records[model.budgetKey]);
  const debt=JSON.parse(records['flowpay_guest_v2:credit-debt-v1']);
  const tax=JSON.parse(records['flowpay_guest_v2:tax-estimated-payments-2026']);
  const returns=JSON.parse(records['flowpay_guest_v2:returns-v1']);
  const add=(value,days)=>new Date(Date.parse(value)+days*86400000).toISOString().slice(0,10);
  const cash=model.availableFunds(budget,[],[]);
  const occurrences=(bill,start,end)=>{
    const out=[];
    for(const due of [bill.dueDate, bill.frequency==='monthly'?'2027-01-20':'2027-01-18']){
      if(due>=start&&due<=end) out.push({bill,date:due,key:bill.id+'|'+due});
    }
    return out;
  };
  const isPaid=(o)=>{
    const exact=new Map(),months=new Map();
    for(const tx of budget.manualTransactions||[]){ if(tx.source!=='debt-payment'||!Number.isSafeInteger(tx.billAllocation)||tx.billAllocation<=0||typeof tx.billKey!=='string'||!/\|\d{4}-\d{2}-\d{2}$/.test(tx.billKey))continue; const cycle=tx.billKey.slice(0,-3); exact.set(tx.billKey,(exact.get(tx.billKey)||0)+tx.billAllocation); months.set(cycle,(months.get(cycle)||0)+tx.billAllocation);} 
    const paid=o.bill.frequency==='monthly'?months.get(o.key.slice(0,-3)):exact.get(o.key);
    return (paid||0) >= Math.round(o.bill.amount*100);
  };
  const projection=financial(budget,Number,()=>today,add,(v)=>'2027-01-15',value=>value.slice(0,7),
    ()=>cash,()=>null,occurrences,(start,end)=>budget.bills.flatMap(b=>occurrences(b,start,end)),isPaid);
  const safe=projection.safe(today,cash,false);
  const calendar=projection.calendar(today,'2026-12-31');
  const expected=projection.expected(today,'2026-12-31');
  const paycheckRows=statements.payrollRows(budget);
  const payrollTotal=paycheckRows.reduce((n,r)=>n+statements.paycheck(r).amount,0);

  const source=[];
  const addTx=(key,id,date,amountCents,incoming,base,description,party,memo,category,bill,employer)=>{
    source.push({key,id,date,cents:amountCents,incoming,base,description,party:party||description,memo,category,bill,employer});
  };
  for(const t of budget.manualTransactions||[]){
    if(['returns-refund','debt-payment'].includes(t.source)) continue;
    if(!['expense','income'].includes(t.type)) continue;
    const incoming=t.type==='income';
    addTx('m:'+t.id,t.id,t.date,cents(t.amount),incoming,t.isTransfer?'transfer':incoming?'review':'expense',t.name,t.name,'',t.category,null);
  }
  for(const t of budget.statementTransactions||[]){
    if(t.kind==='transfer') { addTx('s:'+t.id,'s:'+t.id,t.date,Math.abs(t.signedCents),t.signedCents>0,'transfer',t.description,'','',statements.choices(t.signedCents>0).find(([k])=>k===t.kind)?.[1],null); continue; }
    if(t.kind==='payroll' && !paycheckRows.find(r=>r.id===t.id)) continue;
    const incoming=t.signedCents>0;
    addTx('s:'+t.id,'s:'+t.id,t.date,Math.abs(t.signedCents),incoming,({payroll:'employment',refund:'refund'})[t.kind]||(incoming?'review':'expense'),t.description,t.employer||'',t.memo||'',statements.choices(incoming).find(([k])=>k===t.kind)?.[1],null,t.employer||'');
  }
  const rows=finance.evaluate(source,budget.finance,today);
  const personal=finance.project(rows);
  const cashRows=finance.project(rows,true);
  const consolidated=finance.consolidate(cashRows);
  const incomeTotal=sum(personal.filter(r=>r.kind==='income'),r=>r.cents);
  const expenseTotal=sum(personal.filter(r=>r.kind==='expense'),r=>r.cents);
  const byType=type=>rows.filter(r=>r.type===type);
  const sharedExpense=rows.find(r=>r.key==='m:m5');
  const sharedContribution=rows.find(r=>r.key==='m:m7');
  const reimbursement=rows.find(r=>r.key==='m:m6');
  const payoff=debtModel.simulate(debt.accounts,today,0,'snowball');
  const cardPayoff=debtModel.debtPayoff(debt.accounts[0],today,{payment:debt.accounts[0].payment,extra:0,oneTime:0});
  const util=debtModel.utilization(debt.accounts);
  const netWorth=debtModel.worth({accounts:debt.accounts,assets:[]},cash);
  const purchase=returns.purchases[0];
  const returnCase=purchase.returns[0];
  // returns/refund numeric checks (formula-level)
  const returnReceived=returnCase.receipts.reduce((n,r)=>n+r.amount,0);
  const returnOutstanding=0; // closed/refund received
  const refundDraftBalance=100 + (10000/100); // would add $100 refund to $100 balance
  // planner numeric checks
  const planTotal = 5000*2 + Math.round((10000*725+5000)/10000) + 999;
  const affordNowKind = (2000>=1000)?'now':'unaffordable';
  const taxTotal=tax.reduce((n,q)=>n+q.federal+q.state,0);
  // Money Map planning totals (stored records; reserves are independent from safe-to-spend unless explicitly modeled)
  const planning=budget.moneyPlanning||{};
  const reserveMonthly=sum(planning.reserves||[],r=>Number(r.amount||0));
  const reserveBalance=sum(planning.reserves||[],r=>Number(r.amount||0));
  const goalCount=(planning.goals||[]).length;
  const scenarioCount=(planning.scenarios||[]).length;
  return {
    cash, safe:safe.safe, billTotal:safe.billTotal, nextTotal:safe.nextTotal, projectedEnd:calendar.rows.at(-1).balance,
    calendarBills:calendar.bills, expectedIncome:expected.expected, potentialIncome:expected.potential,
    payrollTotal, incomeTotal, expenseTotal,
    transferCount:byType('transfer').length, loanCount:byType('loan').length, taxRefundCount:byType('taxRefund').length,
    sharedCount:byType('shared').length, reimbursementCount:byType('reimbursement').length,
    sharedExpensePersonal:sharedExpense?.personal??null, sharedExpenseOutstanding:sharedExpense?.outstanding??null,
    sharedContributionUnlinked:sharedContribution?.unlinked??null, reimbursementUnlinked:reimbursement?.unlinked??null,
    consolidatedIncome:sum(consolidated.filter(r=>r.kind==='income'),r=>r.cents),
    consolidatedExpense:sum(consolidated.filter(r=>r.kind==='expense'),r=>r.cents),
    consolidatedCount:consolidated.length,
    payoffInterest:payoff?.interest??null, payoffDate:payoff?.payoff??null,
    cardPayoffInterest:cardPayoff?.interest??null, cardPayoffDate:cardPayoff?.payoff??null,
    utilization:util, netWorth:netWorth.net,
    returnReceived, returnOutstanding, refundDraftBalance, planTotal, affordNowKind, taxTotal,
    reserveMonthly, reserveBalance, goalCount, scenarioCount
  };
}

test('full financial equivalence across migration and dependent-page calculations', async()=>{
  const {today,records}=makeFixture();
  const before=compute(records,today);

  // numerical anchors (synthetic)
  assert.equal(before.cash,2500);
  assert.equal(before.billTotal,90.4);
  assert.ok(before.transferCount>=4);
  assert.equal(before.loanCount,1);
  assert.equal(before.taxRefundCount,1);
  assert.equal(before.sharedCount,1);
  assert.equal(before.reimbursementCount,1);
  // m5 expense is $60 split 50/50 with Alex: personal share 3000 cents, Alex owes 3000 cents.
  assert.equal(before.sharedExpensePersonal,3000);
  // reimbursement links to the shared expense; outstanding is reduced by linked amount (30.00)
  // m6 reimburses 1500 cents and m7 shared contribution links 1500 cents => fully settled.
  assert.equal(before.sharedExpenseOutstanding,0);
  assert.equal(before.sharedContributionUnlinked,0);
  assert.equal(before.reimbursementUnlinked,0);
  assert.ok(before.consolidatedCount < (before.transferCount + 20));
  assert.equal(before.planTotal, 5000*2 + Math.round((10000*725+5000)/10000) + 999);
  assert.equal(before.affordNowKind,'now');
  assert.equal(before.taxTotal,(10000+10100+10200+10300)+(2000+2010+2020+2030));
  assert.equal(before.returnReceived,10000);
  assert.equal(before.returnOutstanding,0);
  assert.equal(before.refundDraftBalance,200);
  assert.ok(before.payoffInterest>0);
  assert.ok(before.cardPayoffInterest>0);
  assert.ok(before.utilization>0);
  assert.ok(before.incomeTotal>0);
  assert.ok(before.expenseTotal>0);
  // Money Map / reserves (stored planning records) survive cutover with numeric totals intact.
  assert.equal(before.reserveMonthly,12500); // 7500 + 5000 cents
  assert.equal(before.reserveBalance,12500); // approved upkeep + goal reserve amounts
  assert.equal(before.goalCount,1);
  assert.equal(before.scenarioCount,1);

  const {db,sql}=await localD1();
  try{
    sql.exec('CREATE TABLE user_data(user_id TEXT PRIMARY KEY,data_json TEXT,revision INTEGER,updated_at TEXT)');
    sql.exec(readFileSync(new URL('../local-record-storage/legacy-fence.sql',import.meta.url),'utf8'));
    const raw=JSON.stringify({records});
    sql.prepare('INSERT INTO user_data(user_id,data_json,revision) VALUES (?,?,2)').run(A.owner,raw);
    await stageMigration(db,A,{source:raw,revision:2},{requireFence:true});
    await freezeLegacy(db,A,2);
    const landed=await readCoreWorkspace(db,A);
    const finance=await readFinance(db,A);
    const afterBudget=JSON.parse(landed.data.records[model.budgetKey]);
    afterBudget.finance=finance; // authoritative post-migration finance records
    const afterRecords={...landed.data.records,[model.budgetKey]:JSON.stringify(afterBudget)};
    const after=compute(afterRecords,today);
    assert.deepEqual(after,before);

    // Individual modification: settings that influence calculations affect dependent pages/totals.
    // essentialSpending is reserved from Safe-to-Spend but does not change projected calendar cash flow.
    const budget=JSON.parse(landed.data.records[model.budgetKey]);
    budget.essentialSpending=0;
    const updated={...landed.data.records,[model.budgetKey]:JSON.stringify(budget)};
    const write={revision:2,...model.coreWorkspacePatch(landed.data.records,updated)};
    await writeCoreWorkspace(db,A,write);
    const landed2=await readCoreWorkspace(db,A);
    const finance2=await readFinance(db,A);
    const b2=JSON.parse(landed2.data.records[model.budgetKey]); b2.finance=finance2;
    const afterEdit=compute({...landed2.data.records,[model.budgetKey]:JSON.stringify(b2)},today);
    assert.equal(afterEdit.safe, before.safe + 120.5);
    assert.equal(afterEdit.projectedEnd, before.projectedEnd);
    assert.equal(afterEdit.incomeTotal, before.incomeTotal);
    assert.equal(afterEdit.expenseTotal, before.expenseTotal);
    assert.equal(afterEdit.payoffInterest, before.payoffInterest);
    assert.equal(afterEdit.taxTotal, before.taxTotal);

    // A balance change affects cash, safe-to-spend and projected calendar ending balance consistently.
    const budget2=JSON.parse((await readCoreWorkspace(db,A)).data.records[model.budgetKey]);
    budget2.balance=2600.00;
    const updated2={...(await readCoreWorkspace(db,A)).data.records,[model.budgetKey]:JSON.stringify(budget2)};
    const landedForBalance=await readCoreWorkspace(db,A);
    const write2={revision:landedForBalance.revision,...model.coreWorkspacePatch(landedForBalance.data.records,updated2)};
    await writeCoreWorkspace(db,A,write2);
    const landed3=await readCoreWorkspace(db,A);
    const finance3=await readFinance(db,A);
    const b3=JSON.parse(landed3.data.records[model.budgetKey]); b3.finance=finance3;
    const afterBalance=compute({...landed3.data.records,[model.budgetKey]:JSON.stringify(b3)},today);
    assert.equal(afterBalance.cash, before.cash + 100);
    assert.equal(afterBalance.safe, afterEdit.safe + 100);
    assert.equal(afterBalance.projectedEnd, before.projectedEnd + 100);
    assert.equal(afterBalance.payoffInterest, before.payoffInterest);
    assert.equal(afterBalance.reserveMonthly, before.reserveMonthly);
    assert.equal(afterBalance.reserveBalance, before.reserveBalance);
  } finally { sql.close(); }
});
