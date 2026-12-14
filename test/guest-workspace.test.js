'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {execFileSync}=require('node:child_process');
execFileSync(process.execPath,['scripts/build-guest-demo.mjs']);
const html=fs.readFileSync('guest-demo.html','utf8');
const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(x=>x[1]);
test('guest output retains original app and excludes all remote financial integrations',()=>{
 for(const id of ['view-dashboard','view-calendar','view-projection','view-calculator','form-bill','form-balance','form-paycheck-calc','flowpay-ui-refresh-script','fp-stage2-script','fp-stage3-script','fp4-script'])assert.ok(html.includes('id="'+id+'"'),id);
 for(const forbidden of ['supabase.co','workers.dev','cdn.plaid.com','flowpayGetAccessToken','flowpay_session_active','flowpay_user_account','fetch(','XMLHttpRequest','sendBeacon','serviceWorker.register'])assert.ok(!html.includes(forbidden),forbidden);
 assert.match(html,/connect-src 'none'/);assert.match(html,/form-action 'none'/);
 assert.ok(!html.includes('id="auth-modal"'));
 scripts.forEach(code=>new vm.Script(code));
});
test('guest persistence ignores production records and never writes production keys',()=>{
 const records=new Map([['flowpay_state','{"balance":99999}'],['flowpay_state_user_real-user','{"balance":88888}'],['sb-session','secret-session']]);
 const reads=[],writes=[];
 const storage={getItem:k=>{reads.push(k);return records.get(k)||null},setItem:(k,v)=>{writes.push(k);records.set(k,v)},removeItem:k=>records.delete(k)};
 const nodes={'guest-save-status':{textContent:''}};
 const context=vm.createContext({localStorage:storage,window:{addEventListener(){}},document:{getElementById:id=>nodes[id],addEventListener(){}},Intl,Number,String,Date,crypto:require('node:crypto').webcrypto,structuredClone,console});
 vm.runInContext(scripts[0],context);
 const core=scripts.find(x=>x.includes('const defaults='));
 vm.runInContext(core,context);
 const runtime=scripts.find(code=>code.includes('function guestSample()')).split("document.addEventListener('DOMContentLoaded'")[0];
 vm.runInContext(runtime,context);
 vm.runInContext('loadGuestBudget(); save();',context);
 assert.equal(vm.runInContext('state.balance',context),2840);
 vm.runInContext('state.balance=1234; save(); state={}; loadGuestBudget();',context);
 assert.equal(vm.runInContext('state.balance',context),1234);
 assert.ok(reads.every(k=>k.startsWith('flowpay_guest_v2:')));
 assert.ok(writes.every(k=>k.startsWith('flowpay_guest_v2:')));
 assert.equal(records.get('flowpay_state_user_real-user'),'{"balance":88888}');
 assert.equal(records.get('sb-session'),'secret-session');
});


test('guest adapter preserves existing balances, backups and newer tab writes',()=>{
 const key='flowpay_guest_v2:budget', backup='flowpay_guest_v2:autosave-backup';
 const original=JSON.stringify({balance:0,bills:[],paychecks:[]});
 const records=new Map([[key,original]]);
 const storage={getItem:k=>records.has(k)?records.get(k):null,setItem:(k,v)=>records.set(k,v),removeItem:k=>records.delete(k)};
 const context=vm.createContext({localStorage:storage,window:{},document:{addEventListener(){}},Intl,Number,String,Date});
 vm.runInContext(scripts[0],context);
 assert.equal(vm.runInContext("guestStorage.getItem('budget')",context),original);
 vm.runInContext("guestStorage.setItem('budget',JSON.stringify({balance:-12.34}))",context);
 assert.equal(records.get(backup),original);
 const newer=JSON.stringify({balance:987.65});
 records.set(key,newer);
 assert.throws(()=>vm.runInContext("guestStorage.setItem('budget',JSON.stringify({balance:1}))",context),/another tab/);
 assert.equal(records.get(key),newer);
});
test('invalid saved budget is never replaced by sample data',()=>{
 const key='flowpay_guest_v2:budget',records=new Map([[key,'{broken']]);
 const context=vm.createContext({localStorage:{getItem:k=>records.get(k)??null,setItem:(k,v)=>records.set(k,v)},window:{},document:{addEventListener(){}},Intl,Number,String,Date});
 vm.runInContext(scripts[0],context);
 assert.throws(()=>vm.runInContext("guestStorage.getItem('budget')",context));
 assert.throws(()=>vm.runInContext("guestStorage.setItem('budget',JSON.stringify({balance:2840}))",context));
 assert.equal(records.get(key),'{broken');
});

test('manual transaction corrections apply only the difference and persist before updating state',()=>{
 const runtime=fs.readFileSync('scripts/guest-workspace-runtime.txt','utf8');
 const code=runtime.slice(runtime.indexOf('function guestCorrectTransaction('),runtime.indexOf('function renderGuestActivity()'));
 let fail=false, saved;
 const context=vm.createContext({state:{balance:1000,manualTransactions:[{id:'a',name:'Groceries',amount:50,type:'expense',date:'2026-11-01',affectsBalance:true}]},structuredClone,day:()=> '2026-11-29',guestStorage:{setItem:(k,v)=>{if(fail)throw Error('storage failed');saved=JSON.parse(v)}}});
 vm.runInContext(code,context);
 assert.equal(vm.runInContext("guestCorrectTransaction('a',{amount:30})",context),1020);
 assert.equal(saved.manualTransactions[0].amount,30);
 fail=true;
 assert.throws(()=>vm.runInContext("guestCorrectTransaction('a',null)",context),/storage failed/);
 assert.equal(vm.runInContext('state.balance',context),1020);
 fail=false;
 assert.equal(vm.runInContext("guestCorrectTransaction('a',null)",context),1050);
 assert.equal(saved.manualTransactions.length,0);
});

test('reconciled and legacy transactions do not change confirmed balance',()=>{
 const runtime=fs.readFileSync('scripts/guest-workspace-runtime.txt','utf8');
 const code=runtime.slice(runtime.indexOf('function guestCorrectTransaction('),runtime.indexOf('function renderGuestActivity()'));
 const state={balance:800,manualTransactions:[{id:'old',name:'Old expense',amount:50,type:'expense',date:'2026-11-01'},{id:'reconciled',name:'Deposit',amount:100,type:'income',date:'2026-11-02',affectsBalance:false},{id:'new',name:'New expense',amount:25,type:'expense',date:'2026-11-29',affectsBalance:true}]};
 const context=vm.createContext({state,structuredClone,day:()=> '2026-11-29',guestStorage:{setItem(){}}});
 vm.runInContext(code,context);
 assert.equal(vm.runInContext("guestCorrectTransaction('old',null)",context),800);
 assert.equal(vm.runInContext("guestCorrectTransaction('reconciled',{amount:200})",context),800);
 assert.equal(vm.runInContext("guestCorrectTransaction('reconciled',null)",context),800);
 assert.equal(vm.runInContext("guestCorrectTransaction('new',null)",context),825);
});

test('monthly recurring bills retain original due day across short months and leap years',()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const context=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},Intl,Date,structuredClone,crypto:require('node:crypto').webcrypto});
 vm.runInContext(core,context);
 for(const [year,feb] of [[2027,'28'],[2028,'29']]){
  const dates=vm.runInContext(`JSON.stringify(occurrences({id:'rent',frequency:'monthly',dueDate:'${year}-01-31'},'${year}-01-01','${year}-04-30').map(o=>o.date))`,context);
  assert.deepEqual(JSON.parse(dates),[`${year}-01-31`,`${year}-02-${feb}`,`${year}-03-31`,`${year}-04-30`]);
 }
});

test('guest spending cutoff ignores potential and overdue income and reserves same-day bills',()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const context=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},Intl,Date,structuredClone,crypto:require('node:crypto').webcrypto});
 vm.runInContext(core,context);
 const result=vm.runInContext(`
 state.paychecks=[{status:'potential',date:plusDays(day(),1),amount:900},{status:'actual',date:plusDays(day(),-1),amount:200},{status:'actual',date:plusDays(day(),5),amount:500}];
 state.bills=[{id:'same',name:'Rent',frequency:'monthly',dueDate:plusDays(day(),5),amount:100}];
 state.paidOccurrences=[];state.includedNextMonthBillIds=[];
 JSON.stringify({cutoff:nextPayDate(),expected:plusDays(day(),5),reserved:safeBreakdown().billTotal})
 `,context);
 const value=JSON.parse(result);assert.equal(value.cutoff,value.expected);assert.equal(value.reserved,100);
});
test('guest paycheck persistence rolls back on storage failure',()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const context=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},Intl,Date,structuredClone,crypto:require('node:crypto').webcrypto,guestStorage:{setItem(){throw Error('storage failure')}}});
 vm.runInContext(core,context);
 assert.equal(vm.runInContext("toast=()=>{};state.balance=500;const snapshot=structuredClone(state);state.balance=700;guestPersistPayChange(snapshot);state.balance",context),500);
});

test('guest calendar excludes speculative and already received income from projected balances',()=>{
 const core=scripts.find(x=>x.includes('const defaults='));

 const cells=[];
 const grid={innerHTML:'',append(cell){cells.push(cell)}};
 const context=vm.createContext({calendarMonth:'2027-01',day:()=> '2027-01-10',effectiveBalance:()=>1000,billsBetween:()=>[],selectedBankBalance:()=>null,plusMonths:()=> '2027-02-10',monthKey:s=>s.slice(0,7),state:{includedNextMonthBillIds:[],bills:[],paychecks:[{name:'Potential',date:'2027-01-11',status:'potential',amount:500},{name:'Received',date:'2027-01-12',status:'received',amount:200},{name:'Expected',date:'2027-01-13',status:'actual',amount:300}]},$:()=>grid,document:{createElement:()=>({dataset:{},classList:{add(){}}})},money:n=>'$'+n,num:n=>Number(n)||0,esc:s=>s,showPast:true,potentialIncomeThrough:()=>0});
 context.plusDays=(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
 vm.runInContext(fs.readFileSync('scripts/guest-financial-accuracy.txt','utf8')+'\nrenderCalendar()',context);
 const cell=d=>cells.find(c=>c.dataset.calendarDate==='2027-01-'+d).innerHTML;
 assert.match(cell('09'),/—/);
 assert.match(cell('11'),/\$1000<\/div>/);
 assert.match(cell('12'),/\$1000<\/div>/);
 assert.match(cell('13'),/\$1300<\/div>/);
 assert.match(cell('13'),/Opening balance \$1000/);
 assert.match(cell('13'),/Closing balance \$1300/);
});

test('guest received paycheck lifecycle adjusts balance exactly once and reverses edits and deletion',async()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const handlers=core.split('\n').find(line=>line.includes("bind('form-mark-received','submit'")&&line.includes("bind('form-edit-paycheck','submit'"));
 assert.ok(handlers);
 const fields={},callbacks={};
 const context=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},Intl,Date,structuredClone,crypto:require('node:crypto').webcrypto,guestStorage:{setItem(){}},fields,callbacks,flowpayConfirm:async()=>true});
 vm.runInContext(core,context);
 vm.runInContext("state.balance=1000;state.paychecks=[{id:'p',name:'Salary',amount:200,date:day(),status:'actual'}];render=()=>{};toast=()=>{};closeModal=()=>{};log=()=>{};",context);
 vm.runInContext("{const $=id=>fields[id]??={value:''};const bind=(id,event,fn)=>callbacks[id]=fn;"+handlers+"}",context);
 vm.runInContext("fields['receive-paycheck-id']={value:'p'};fields['receive-paycheck-amount']={value:'200'};fields['receive-paycheck-date']={value:day()};",context);
 const event={preventDefault(){}};
 await callbacks['form-mark-received'](event);
 assert.equal(vm.runInContext('state.balance',context),1200);
 await callbacks['form-mark-received'](event);
 assert.equal(vm.runInContext('state.balance',context),1200);
 vm.runInContext("fields['edit-paycheck-id']={value:'p'};fields['edit-paycheck-name']={value:'Salary'};fields['edit-paycheck-amount']={value:'250'};fields['edit-paycheck-date']={value:day()};",context);
 await callbacks['form-edit-paycheck'](event);
 assert.equal(vm.runInContext('state.balance',context),1250);
 await callbacks['paychecks-table-body']({target:{closest:()=>({dataset:{id:'p',payAction:'delete'}})}});
 assert.equal(vm.runInContext('state.balance',context),1000);
 assert.equal(vm.runInContext('state.paychecks.length',context),0);
});

test('guest paycheck cutoff excludes potential and overdue income',()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const context=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},Intl,Date,structuredClone,crypto:require('node:crypto').webcrypto});
 vm.runInContext(core,context);
 vm.runInContext(`state.paychecks=[{status:'potential',date:plusDays(day(),1),amount:500},{status:'actual',date:plusDays(day(),-1),amount:400},{status:'received',date:plusDays(day(),2),amount:300},{status:'actual',date:plusDays(day(),5),amount:600}]`,context);
 assert.equal(vm.runInContext('nextPayDate()',context),vm.runInContext('plusDays(day(),5)',context));
 assert.equal(vm.runInContext('potentialIncomeThrough()',context),500);
});
test('paycheck persistence rolls back on storage failure',()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const context=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},Intl,Date,structuredClone,crypto:require('node:crypto').webcrypto});
 vm.runInContext(core,context);
 let saved;
 vm.runInContext("state.balance=1000; state.paychecks=[]; toast=()=>{};",context);
 context.guestStorageMock={setItem(k,v){saved=JSON.parse(v)}};
 // Test the generated helper in isolation with an injectable storage adapter.
 const helper=core.match(/function guestPersistPayChange\(before\)\{[^\n]+/)[0];
 const isolated=vm.createContext({state:{balance:1500},guestStorage:context.guestStorageMock,toast(){}});
 vm.runInContext(helper,isolated);
 assert.equal(vm.runInContext('guestPersistPayChange({balance:1000})',isolated),true);
 assert.equal(saved.balance,1500);
 isolated.guestStorage.setItem=()=>{throw Error('quota')};
 assert.equal(vm.runInContext('guestPersistPayChange({balance:1000})',isolated),false);
 assert.equal(isolated.state.balance,1000);
});

test('generated paycheck handlers reconcile deposits and prevent double receipt',async()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const line=core.split('\n').find(x=>x.includes("bind('form-mark-received','submit'"));
 assert.ok(line);
 const handlers={},nodes={};
 const context=vm.createContext({state:{balance:1000,paychecks:[{id:'a',name:'Salary',amount:500,date:'2026-11-30',status:'actual'}]},bind:(id,event,fn)=>handlers[id]=fn,$:id=>nodes[id]??=( {value:''}),structuredClone,day:()=> '2026-11-30',log(){},money:String,toast(){},closeModal(){},render(){},flowpayConfirm:async()=>true,guestPersistPayChange:()=>true});
 context.num=n=>Number(n)||0;
 vm.runInContext(fs.readFileSync('scripts/guest-financial-accuracy.txt','utf8')+'\n'+line,context);
 const submit={preventDefault(){}};
 Object.assign(nodes,{'receive-paycheck-id':{value:'a'},'receive-paycheck-amount':{value:'500'},'receive-paycheck-date':{value:'2026-11-30'}});
 await handlers['form-mark-received'](submit);
 assert.equal(context.state.balance,1500);
 await handlers['form-mark-received'](submit);
 assert.equal(context.state.balance,1500);
 Object.assign(nodes,{'edit-paycheck-id':{value:'a'},'edit-paycheck-name':{value:'Salary'},'edit-paycheck-amount':{value:'600'},'edit-paycheck-date':{value:'2026-11-30'}});
 await handlers['form-edit-paycheck'](submit);
 assert.equal(context.state.balance,1600);
 await handlers['paychecks-table-body']({target:{closest:()=>({dataset:{id:'a',payAction:'delete'}})}});
 assert.equal(context.state.balance,1000);
});

test('safe to spend reserves bills due on the next confirmed payday',()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const context=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},Intl,Date,structuredClone,crypto:require('node:crypto').webcrypto});
 vm.runInContext(core,context);
 vm.runInContext(`state.balance=1000;state.paychecks=[{status:'actual',date:plusDays(day(),5),amount:500},{status:'potential',date:plusDays(day(),1),amount:900}];state.bills=[{id:'b',name:'Rent',amount:200,frequency:'monthly',dueDate:plusDays(day(),5)}];state.paidOccurrences=[];state.includedNextMonthBillIds=[];state.essentialSpending=0;state.pendingTransactions=0;state.emergencyBuffer=0;effectiveBalance=()=>1000;selectedBankBalance=()=>null;`,context);
 assert.equal(vm.runInContext('safeBreakdown().billTotal',context),200);
 assert.equal(vm.runInContext('safeBreakdown().safe',context),800);
});
test('calendar displays past entries without replaying historical or potential income',()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const cells=[];
 class FixedDate extends Date {constructor(...args){super(...(args.length?args:['2026-11-15T12:00:00Z']))} static now(){return new FixedDate().getTime()}}
 const grid={innerHTML:'',append(x){cells.push(x)}};
 const context=vm.createContext({document:{addEventListener(){},getElementById:()=>grid,createElement:()=>({dataset:{},classList:{add(){}}})},window:{addEventListener(){}},Intl,Date:FixedDate,structuredClone,crypto:require('node:crypto').webcrypto});
 vm.runInContext(core,context);
 vm.runInContext(`calendarMonth='2026-11';effectiveBalance=()=>1000;
 state.bills=[{id:'bill',name:'Long recurring insurance payment for November',frequency:'monthly',dueDate:'2026-11-18',amount:10}];
 state.paychecks=[{name:'Historical deposit',status:'received',date:'2026-11-10',amount:300},{name:'Possible deposit',status:'potential',date:'2026-11-16',amount:500},{name:'Confirmed deposit',status:'actual',date:'2026-11-17',amount:200},{name:'Long employer payroll entry for November',status:'actual',date:'2026-11-18',amount:100}];renderCalendar();`,context);
 const cell=d=>cells.find(c=>c.dataset.calendarDate===d).innerHTML;
 assert.match(cell('2026-11-10'),/Historical deposit/);
 assert.match(cell('2026-11-10'),/—/);
 assert.match(cell('2026-11-16'),/\$1,000\.00/);
 assert.match(cell('2026-11-17'),/\$1,200\.00/);
 const busyDay=cell('2026-11-18');
 assert.match(busyDay,/Opening balance \$1,200\.00/);
 assert.match(busyDay,/title="Long recurring insurance payment for November">[^<]+<\/span><span class="guest-calendar-entry-amount">-\$10\.00/);
 assert.match(busyDay,/title="Long employer payroll entry for November">[^<]+<\/span><span class="guest-calendar-entry-amount">\+\$100\.00/);
 assert.match(busyDay,/Closing balance \$1,290\.00/);
});

test('tax totals exclude projected income, future dates and other years; missing details stay unknown',()=>{
 const code=scripts.find(x=>x.includes('function guestTaxTotals('));
 assert.ok(code);
 const ctx=vm.createContext({document:{addEventListener(){}}});
 vm.runInContext(code,ctx);
 vm.runInContext(`const p={status:'received',date:'2026-11-01',amount:800,taxBreakdown:{gross:100000,federal:10000,stateTax:3000,socialSecurity:4000,medicare:1000,other:2000}};
 const records=[p,{status:'received',date:'2026-10-01',amount:500},{...p,status:'actual'},{...p,status:'potential'},{...p,date:'2025-11-01'},{...p,date:'2026-12-30'}];
 const totals=guestTaxTotals(records,'2026','','2026-12-01');`,ctx);
 assert.equal(vm.runInContext('totals.count',ctx),2);
 assert.equal(vm.runInContext('totals.complete',ctx),1);
 assert.equal(vm.runInContext('totals.net',ctx),130000);
 assert.equal(vm.runInContext('totals.tax',ctx),18000);
 assert.equal(vm.runInContext('totals.afterTax',ctx),82000);
 assert.equal(vm.runInContext("guestTaxTotals(records,'2026','11','2026-12-01').net",ctx),80000);
 assert.equal(vm.runInContext('guestTaxBreakdown({...p,amount:900})',ctx),null);
 assert.equal(vm.runInContext('guestTaxBreakdown({...p,taxBreakdown:{...p.taxBreakdown,federal:-1}})',ctx),null);
});

test('2026 regular tax estimator matches federal bracket boundaries and NC rate',()=>{
 const code=scripts.find(x=>x.includes('function guestEstimate2026('));assert.ok(code);
 const ctx=vm.createContext({document:{addEventListener(){}}});vm.runInContext(code,ctx);
 const estimate=(...args)=>vm.runInContext('guestEstimate2026('+args.map(x=>JSON.stringify(x)).join(',')+')',ctx);
 for(const [status,boundary,tax] of [['single',12400,1240],['single',50400,5800],['joint',100800,11600],['head',17700,1770],['separate',12400,1240]]){
 assert.equal(estimate(status,boundary,0,0,0,0,0,0,0).federal,tax);
 }
 const x=estimate('single',48500,16100,12750,0,0,0,4500,1650);
 assert.equal(x.federal,3640);assert.equal(x.nc,1426.43);
 assert.ok(Math.abs(x.federalRefund-860)<.001);
 assert.ok(Math.abs(x.stateRefund-223.57)<.001);
 assert.equal(estimate('single',10000,16100,12750,500,500,100,0,0).federalRefund,100);
 assert.equal(estimate('single',12400,0,0,0,0,0,1240,0).federalRefund,0);
 assert.equal(estimate('single',12400,0,0,0,0,0,1000,0).federalRefund,-240);
 assert.equal(estimate('invalid',100,0,0,0,0,0,0,0),null);
 assert.equal(estimate('single',-100,0,0,0,0,0,0,0),null);
});

test('historical tax records contribute to tax totals without modifying budget paychecks',()=>{
 const code=scripts.find(x=>x.includes('function guestTaxRecords('));assert.ok(code);
 const ctx=vm.createContext({document:{addEventListener(){}}});vm.runInContext(code,ctx);
 vm.runInContext(`const budget={balance:1200,paychecks:[{id:'a',status:'received',date:'2026-01-01',amount:500}],taxHistory:[{id:'b',taxOnly:true,status:'received',date:'2026-02-01',amount:800,taxBreakdown:{gross:100000,federal:10000,stateTax:3000,socialSecurity:4000,medicare:1000,other:2000}}]};const snapshot=JSON.stringify(budget);const totals=guestTaxTotals(guestTaxRecords(budget),'2026','','2026-12-01');`,ctx);
 assert.equal(vm.runInContext('totals.net',ctx),130000);
 assert.equal(vm.runInContext('totals.complete',ctx),1);
 assert.equal(vm.runInContext('totals.federal',ctx),10000);
 assert.equal(vm.runInContext('JSON.stringify(budget)===snapshot',ctx),true);
 assert.equal(vm.runInContext('budget.paychecks.length',ctx),1);
 assert.equal(vm.runInContext('guestTaxRecords({}).length',ctx),0);
});

test('bulk historical entry validates dates, cents and duplicate rows before saving',()=>{
 const code=scripts.find(x=>x.includes('function bulkValidate('));assert.ok(code);
 const start=code.indexOf('function bulkValidate('),end=code.indexOf('const bulkButton=',start);
 const ctx=vm.createContext({});vm.runInContext(code.slice(start,end),ctx);
 const row={name:'Employer',date:'2026-01-09',amount:'450.25'};
 const validate=(rows,existing=[])=>vm.runInContext('bulkValidate('+JSON.stringify(rows)+','+JSON.stringify(existing)+',"2026-12-01")',ctx);
 assert.equal(validate([row,row]).duplicates,1);
 assert.equal(validate([row],[{status:'received',date:row.date,amount:450.25}]).duplicates,1);
 assert.equal(validate([row]).records[0].taxOnly,true);
 assert.equal(validate([row]).records[0].amount,450.25);
 for(const bad of [{date:'2026-02-30'},{date:'2026-12-02'},{amount:'0'},{amount:'1.001'},{name:''}])assert.ok(validate([row,{...row,...bad}]).error);
});

test('freelance totals isolate tax years, preserve cents and allow business losses',()=>{
 const code=scripts.find(x=>x.includes('function guestFreelanceTotals('));assert.ok(code);
 const start=code.indexOf('function guestFreelanceTotals('),end=code.indexOf('const freelanceButton=',start);
 const ctx=vm.createContext({});vm.runInContext(code.slice(start,end),ctx);
 vm.runInContext(`const records=[{date:'2026-01-01',gross:8500.25,expenses:1250.10},{date:'2025-12-31',gross:100,expenses:0},{date:'2026-02-01',gross:10,expenses:20}];const before=JSON.stringify(records);const totals=guestFreelanceTotals(records,'2026');`,ctx);
 assert.equal(vm.runInContext('totals.gross',ctx),851025);
 assert.equal(vm.runInContext('totals.expenses',ctx),127010);
 assert.equal(vm.runInContext('totals.profit',ctx),724015);
 assert.equal(vm.runInContext('guestFreelanceTotals([{date:"2026-01-01",gross:10,expenses:20}],"2026").profit',ctx),-1000);
 assert.equal(vm.runInContext('JSON.stringify(records)===before',ctx),true);
 assert.equal(vm.runInContext('guestFreelanceTotals([],"2026").profit',ctx),0);
});

test('business expense totals allocate business use in cents and isolate years',()=>{
 const code=scripts.find(x=>x.includes('function guestExpenseTotals('));assert.ok(code);
 const start=code.indexOf('function guestExpenseTotals('),end=code.indexOf('function resetExpense(',start);
 const ctx=vm.createContext({});vm.runInContext(code.slice(start,end),ctx);
 const result=vm.runInContext('guestExpenseTotals([{date:"2026-01-01",amount:120,businessPercent:65},{date:"2026-02-01",amount:10.01,businessPercent:50},{date:"2026-03-01",amount:50,businessPercent:0},{date:"2025-12-31",amount:100,businessPercent:100}],"2026")',ctx);
 assert.equal(result.paid,18001);assert.equal(result.business,8301);
 assert.equal(vm.runInContext('guestExpenseTotals([],"2026").business',ctx),0);
});

function calculateScheduleSE(...inputs) {
 const code=scripts.find(script=>script.includes('function guestSE2026('));
 assert.ok(code);
 const start=code.indexOf('function guestSE2026(');
 const end=code.indexOf('const seButton=',start);
 assert.ok(end>start);
 const ctx=vm.createContext({inputs});
 const result=vm.runInContext(code.slice(start,end)+';guestSE2026(...inputs)',ctx);
 return result && {...result};
}

test('Schedule SE applies the $400 net-earnings threshold before display rounding',()=>{
 assert.equal(calculateScheduleSE(433.13,0,0,'single').total,0);
 const exact=calculateScheduleSE(400/.9235,0,0,'single');
 assert.equal(exact.total,61.20);
 assert.deepEqual(calculateScheduleSE(433.14,0,0,'single'),{
  earnings:400,social:49.60,medicare:11.60,additional:0,total:61.20,deduction:30.60
 });
});

test('business losses do not offset wages for Additional Medicare or create a deduction',()=>{
 assert.deepEqual(calculateScheduleSE(-20000,184500,250000,'single'),{
  earnings:0,social:0,medicare:0,additional:0,total:0,deduction:0
 });
});

test('combined Social Security wages use the 2026 cap but regular Medicare is uncapped',()=>{
 assert.deepEqual(calculateScheduleSE(10000,180000,180000,'single'),{
  earnings:9235,social:558,medicare:267.82,additional:0,total:825.82,deduction:412.91
 });
 for(const wages of [184500,190000]){
  const result=calculateScheduleSE(10000,wages,190000,'single');
  assert.equal(result.social,0);
  assert.equal(result.medicare,267.82);
 }
 assert.equal(calculateScheduleSE(300000,0,0,'single').social,22878);
});

test('Additional Medicare uses filing status and separate Medicare wages and is not deductible',()=>{
 for(const [status,threshold] of [
  ['single',200000],['joint',250000],['separate',125000],['head',200000],['survivor',200000]
 ]){
  const exactly=calculateScheduleSE(10000,0,threshold-9235,status);
  assert.equal(exactly.additional,0,status);
  const result=calculateScheduleSE(10000,0,threshold-8235,status);
  assert.equal(result.additional,9,status);
  assert.equal(result.total-exactly.total,9,status);
  assert.equal(result.deduction,exactly.deduction,status);
 }
 assert.equal(calculateScheduleSE(10000,0,300000,'joint').additional,83.12);
});

test('Schedule SE rejects invalid amounts or filing statuses',()=>{
 for(const values of [[NaN,0,0,'single'],[1,-1,0,'joint'],[1,0,-1,'single'],[1,0,0,'constructor']]){
  assert.equal(calculateScheduleSE(...values),null);
 }
});

function planningFunctions(){
 const code=scripts.find(script=>script.includes('function guestAnnualize2026('));
 assert.ok(code);
 const se=code.slice(code.indexOf('function guestSE2026('),code.indexOf('const seButton='));
 const calculators=code.slice(code.indexOf('function guestAnnualize2026('),code.indexOf('const planningButton='));
 const regular=scripts.find(script=>script.includes('function guestEstimate2026('));
 const ctx=vm.createContext({document:{addEventListener(){}}});
 vm.runInContext(regular,ctx);
 return vm.runInContext(se+calculators+';({guestAnnualize2026,guestFederal2026,guestPlanningEstimate2026,guestPaymentLedger2026})',ctx);
}

test('guest projections annualize partial 2026 earnings and stop extrapolating after year end',()=>{
 const {guestAnnualize2026}=planningFunctions();
 assert.equal(guestAnnualize2026(1810,'2026-06-30'),3650);
 assert.equal(guestAnnualize2026(-1810,'2026-06-30'),-3650);
 assert.equal(guestAnnualize2026(1234.56,'2027-01-01'),1234.56);
 assert.equal(guestAnnualize2026(0,'2025-12-31'),null);
});

test('federal brackets are progressive and state estimates reconcile independently',()=>{
 const {guestFederal2026,guestPlanningEstimate2026}=planningFunctions();
 for(const [status,income,tax] of [['single',50400,5800],['joint',100800,11600],['head',67450,7740],['separate',384350,103291.75],['survivor',100800,11600]]){
  assert.equal(guestFederal2026(status,income),tax);
 }
 const values={status:'single',income:66500,profit:0,ss:66500,med:66500,deduction:16100,federalWithheld:5000,stateWithheld:900,stateTax:1500};
 const estimate=guestPlanningEstimate2026(values,50000,10000);
 assert.equal(estimate.taxable,50400);
 assert.equal(estimate.federalBalance,-300);
 assert.equal(estimate.stateBalance,-500);
 assert.equal(estimate.combined,-800);
 assert.equal(estimate.federalReserve+estimate.stateReserve,800);
 const high=guestPlanningEstimate2026({...values,income:250000,med:250000},0,0);
 assert.equal(high.federalTax-guestFederal2026('single',high.taxable),450);
});

test('quarterly payments preserve cents and malformed saved values require recovery',()=>{
 const {guestPaymentLedger2026}=planningFunctions();
 assert.equal(guestPaymentLedger2026(null).length,4);
 const raw=JSON.stringify([{federal:12345,state:25},...Array.from({length:3},()=>({federal:0,state:0}))]);
 assert.equal(guestPaymentLedger2026(raw)[0].federal,12345);
 assert.equal(guestPaymentLedger2026(raw.replace('12345','-1')),null);
 assert.equal(guestPaymentLedger2026('{}'),null);
 assert.equal(guestPaymentLedger2026('invalid'),null);
});

test('tax projection scenarios and estimate input signatures preserve the enabled-year boundary',()=>{
 const body=fs.readFileSync('scripts/guest-tax-planning.txt','utf8').split('function guestFederal2026')[0];
 const c=vm.createContext({Date});
 vm.runInContext(body,c);
 assert.equal(vm.runInContext("guestTaxProjection(2026,'2026-06-01','recorded',400,800)",c),400);
 assert.equal(vm.runInContext("guestTaxProjection(2026,'2026-06-01','scenario',400,-125)",c),275);
 assert.equal(vm.runInContext("guestTaxProjection(2026,'2026-06-01','scenario',400,null)",c),null);
 assert.equal(vm.runInContext("guestTaxProjection(2026,'2027-01-01','scenario',400,999)",c),400);
 assert.equal(vm.runInContext("Object.keys(guestTaxPlans).join(',')",c),'2026');
 const stamp=vm.runInContext('guestTaxEstimateStamp',c);
 assert.notEqual(stamp(2026,{profit:10},'old',{},'pace',[]),stamp(2026,{profit:20},'old',{},'pace',[]));
 assert.notEqual(stamp(2026,{},'old',{},'pace',[]),stamp(2026,{},'new',{},'pace',[]));
});

test('recurring bill preview uses an inclusive end date and the existing payment keys',()=>{
 const core=scripts.find(x=>x.includes('const defaults='));
 const context=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},Intl,Date,structuredClone,crypto:require('node:crypto').webcrypto});
 vm.runInContext(core,context);
 const scheduled=vm.runInContext(`JSON.stringify(occurrences({
   id:'legacy',dueDate:'2026-12-11',frequency:'weekly',endDate:'2026-12-18'
 },'2026-12-11','2027-02-11').map(({key})=>key))`,context);
 assert.deepEqual(JSON.parse(scheduled),['legacy|2026-12-11','legacy|2026-12-18']);
 const billForm=scripts.find(source=>source.includes('guest-bill-settings'));
 assert.match(billForm,/occurrences\(bill,due.value,plusMonths\(due.value,2\)\)/);
 assert.match(core,/state\.bills\[i\]=\{\.\.\.state\.bills\[i\],\.\.\.b\}/);
});
