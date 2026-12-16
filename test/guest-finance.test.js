'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const read=name=>fs.readFileSync('scripts/guest-'+name+'.txt','utf8');
const model=Function(read('finance-model')+';return financeModel()')();
const today='2026-12-31',part=(value=5000,name='Lee',unit='%')=>({name,unit,value});
const expense=(key,cents,date='2026-03-01')=>({key,cents,date,bill:'home',base:'expense',incoming:false});
const deposit=(key,cents,date='2026-04-01')=>({key,cents,date,party:'Zelle – Taylor',base:'review',incoming:true});
const rule={id:'shared-home',bill:'home',type:'expense',incoming:false,parts:[part()],start:'2026-03-01'};
const evaluate=(rows,entries=[],rules=[rule])=>model.evaluate(rows,{entries,rules},today);
const link=(key,amount,name='Lee')=>({key,amount,name});
const payment=(key,...links)=>[key,{type:'shared',links}];
test('variable bills, inclusive start and end dates and odd cents conserve every cent',()=>{
 const rows=evaluate([expense('old',100,'2026-02-28'),expense('a',110103),expense('b',119009,'2026-04-30'),expense('c',900,'2026-05-01')],[],[{...rule,end:'2026-04-30'}]);
 assert.deepEqual(rows.map(t=>t.personal),[100,55052,59505,900]);
 for(const t of rows)assert.equal(t.personal+t.outstanding,t.cents);
});
test('fixed plus custom percentages and largest remainders',()=>{
 assert.deepEqual(model.split(101,[part(5000),part(5000,'Jo')]).shares.map(p=>p.due),[51,50]);
 assert.equal(model.split(1099,[part(300,'A','$'),part(2500)]).personal,525);
 assert.throws(()=>model.split(101,[part(51,'A','$'),part()]));
 assert.throws(()=>model.split(101,[part(),part(5000,'lee')]));
});
test('early, partial, late and spanning payments reduce cash exactly once, never personal share',()=>{
 const source=[expense('a',10000),expense('b',12000,'2026-04-01'),deposit('x',3000,'2026-02-14'),deposit('y',4000,'2026-05-08')];
 const before=JSON.stringify(source);
 const rows=evaluate(source,[payment('x',link('a',3000)),payment('y',link('a',2500),link('b',1500))]);
 assert.deepEqual(rows.slice(0,2).map(t=>[t.personal,t.net,t.received,t.outstanding,t.over]),[[5000,4500,5500,0,500],[6000,10500,1500,4500,0]]);
 assert.deepEqual(model.project(rows).map(t=>t.cents),[5000,6000]);
 assert.deepEqual(model.project(rows,true).map(t=>t.cents),[10000,12000,3000,4000]);
 assert.equal(JSON.stringify(source),before);
});
test('unsplit reimbursement offsets the original expense once and cannot reuse a deposit',()=>{
 const rows=evaluate([expense('a',1000),expense('b',900),deposit('x',600)],[['x',{type:'reimbursement',links:[link('a',600,''),link('b',600,'')]}]],[]);
 assert.deepEqual(model.project(rows).map(t=>t.cents),[400,900]);
});
test('duplicate imports, pending replacements and unpaid shares',()=>{
 const a=expense('a',5000),b=deposit('b',2500);
 const entries=[payment('b',link('a',2500))];
 assert.equal(evaluate([a,{...b,pending:true}],entries)[0].outstanding,2500);
 const rows=evaluate([a,a,{...b,key:'pending',pending:true},b,b],entries);
 assert.equal(rows.length,2);assert.equal(rows[0].outstanding,0);
});
test('normalized sender alone suggests, memo disambiguates, conflicts review, manual wins',()=>{
 const a={...deposit('a',9000),memo:'Invoice 57'},b=deposit('b',9000);
 const r={incoming:true,type:'freelance',party:'zelle taylor',start:''};
 assert.equal(evaluate([a],[],[r])[0].suggestion,'freelance');
 const work={...r,memo:'invoice',min:8000,max:9000};
 assert.deepEqual(evaluate([a,b],[],[work]).map(t=>t.type),['freelance','review']);
 assert.equal(evaluate([a],[],[work,r])[0].type,'review');
 assert.equal(evaluate([a],[['a',{type:'gift'}]],[work])[0].type,'gift');
 assert.equal(evaluate([a],[],[{...work,disabled:true}])[0].type,'review');
});
test('historical selection, audit and undo leave source data unchanged',()=>{
 const rows=[expense('a',5000),expense('b',8000)];
 const book=model.change({},{rules:[{...rule,exclude:['b']}]},'save',today);
 assert.deepEqual(model.evaluate(rows,book,today).map(t=>t.personal),[2500,8000]);
 const undo=model.undo(book,today);
 assert.equal(undo.history.length,2);assert.equal(book.history[0].undone,undefined);
 assert.deepEqual(model.evaluate(rows,undo,today).map(t=>t.personal),[5000,8000]);
});
test('selected bank cash uses posted USD records independently of reconciled personal data',()=>{
 const bank=[{id:'a',amount:100.01,transaction_date:today,match:{kind:'bill',target:'home|'+today}},
 {id:'b',amount:-80,transaction_date:today,match:{kind:'separate'}},
 {id:'c',amount:-45,transaction_date:today,match:{kind:'manual',target:'m'}},
 {id:'d',amount:-75,transaction_date:today,pending:true}];
 const window={financeBank:()=>[...bank,bank[1]]};
 const data=Function('window','return '+read('financial-insights').split("  document.addEventListener('DOMContentLoaded'")[0]+read('finance-model')+read('finance-ui')+';return financeData;})()')(window);
 const budget={bankAccountId:'test',manualTransactions:[{id:'m',type:'income',amount:45,date:today,name:'Zelle'}],finance:{rules:[rule],entries:[['m:m',{type:'freelance'}]]}};
 const result=data(budget,today);
 assert.deepEqual(result.personal.map(t=>t.cents),[4500,5001]);
 assert.deepEqual(result.cash.map(t=>t.cents),[10001,8000,4500]);
});
test('consolidation retains unmatched transfers and equal unrelated deposits',()=>{
 const a={transfer:true,account:'one',date:today,cents:400,kind:'expense'};
 const b={...a,account:'two',kind:'income'},c={...b,transfer:false};
 assert.deepEqual(model.consolidate([a,b,c]),[c]);
 assert.deepEqual(model.consolidate([a,c]),[a,c]);
});

test('transaction search combines terms and preserves dropdown order when cleared',()=>{
 const choices=['2026-06-10 Café $1,200.50 River shared','2026-05-01 River freelance'].map((s,i)=>[i,s,model.searchText(s)]);
 const find=query=>model.search(choices,query).map(([id])=>id);
 assert.deepEqual(find(' RIVER  cafe '),[0]);
 assert.deepEqual(find('1200.50'),[0]);
 assert.deepEqual(find('$1,200.50'),[0]);
 assert.deepEqual(find('2026-05 freelance'),[1]);
 assert.deepEqual(find('missing'),[]);
 assert.deepEqual(find(''),[0,1]);
});

test('three participants conserve cents on variable bills and keep reimbursements out of income',()=>{
 const splitRule={...rule,parts:[part(3333,'A'),part(3333,'B'),part(1111,'C')]};
 const source=[expense('jan',126001),expense('feb',119805,'2026-04-01'),deposit('cash',3000)];
 const rows=evaluate(source,[payment('cash',link('jan',3000,'A'))],[splitRule]);
 for (const row of rows.slice(0,2)) {
  assert.equal(row.personal+model.sum(row.shares,p=>p.due),row.cents);
 }
 assert.notEqual(rows[0].shares[0].due,rows[1].shares[0].due);
 assert.equal(rows[0].received,3000);
 assert.equal(rows[0].net,123001);
 assert.equal(model.project(rows).some(row=>row.kind==='income'),false);
});

test('loan and tax entries remain cash inflows without becoming earned income',()=>{
 const src=[{...deposit('loan',95000),description:'CRB UPSTART LOAN'},
  {...deposit('tax',31000),description:'IRS TREAS 310 TAX REF'},
  {...deposit('sale',12500),description:'Bicycle sale'}];
 const rows=evaluate(src,[['sale',{type:'propertySale'}]],[]);
 assert.deepEqual(rows.map(t=>t.type),['loan','taxRefund','propertySale']);
 assert.equal(model.project(rows).length,0);
 assert.deepEqual(model.project(rows,true).map(t=>t.cents),[95000,31000,12500]);
 assert.equal(evaluate(src,[['loan',{type:'transfer'}]],[])[0].type,'transfer');
 assert.equal(evaluate(src,[],[{incoming:true,party:'Zelle Taylor',description:'CRB UPSTART LOAN',type:'reimbursement'}])[0].type,'reimbursement');
});

test('inflow detection distinguishes disbursements, weak evidence and repayments',()=>{
 for(const description of ['NCDOR IND INCOME','NCSTTAXRFD'])assert.equal(model.inflowSignal({incoming:true,description}).type,'taxRefund');
 assert.deepEqual(model.inflowSignal({incoming:true,description:'UPSTART LOAN'}),{type:'loan',automatic:false});
 for(const [incoming,description] of [[false,'LOAN DISBURSEMENT'],[true,'UPSTART LOAN PAYMENT'],[true,'IRS TREAS 310 SSA']]){
  assert.equal(model.inflowSignal({incoming,description}),null);
 }
});

test('loan links and refund metadata keep bank amounts and dates independent',()=>{
 const loan=model.loanDetails({account:'loan-a',principal:100000},['loan-a']);
 assert.equal(loan.originationFee,null);
 assert.equal(loan.principal,100000);
 assert.throws(()=>model.loanDetails({account:'loan-b'},['loan-a']));
 for(const jurisdiction of ['federal','state','local','unknown']){
  const refund=model.refundDetails({jurisdiction,state:'NC',year:'2025',received:'2026-04-05'},12500,today);
  assert.equal(refund.jurisdiction,jurisdiction);
  assert.equal(refund.year,'2025');
  assert.equal(refund.received,'2026-04-05');
  assert.equal(refund.state,jurisdiction==='state'?'NC':'');
  assert.equal(refund.taxable,undefined);
 }
 assert.throws(()=>model.refundDetails({amount:12501},12500,today));
 assert.equal(model.refundDetails({},12500,today).year,'');
});


test('incremental history changes only the targeted overrides and reverses batches in order',()=>{
 const original={entries:[['a',{type:'transfer'}],['b',{type:'gift'}],['c',{type:'shared'}]],rules:[rule]};
 const next=model.change(original,{entries:[['c',{type:'shared'}],['a',{type:'loan'}],['d',{type:'benefit'}]],rules:[]},'Batch',today);
 const event=next.history[0];
 assert.equal(event.v,1);
 assert.ok(event.id);
 assert.equal(event.before,undefined);
 assert.equal(event.delta.entries.some(([key])=>key==='b'),true);
 const undone=model.undo(next,today);
 assert.deepEqual(undone.entries,original.entries);
 assert.deepEqual(undone.rules,original.rules);
 assert.equal(undone.history[1].target,event.id);
});

test('legacy compaction preserves audit metadata, financial outputs and the full active undo chain',()=>{
 let legacy={entries:[],rules:[rule],history:[]};
 const source=[];
 for(let i=0;i<110;i++){
  const key='deposit-'+i;
  source.push(deposit(key,1000+i));
  legacy={...legacy,entries:[...legacy.entries,[key,{type:i%2?'loan':'taxRefund'}]],
   history:[...legacy.history,{title:'Classified deposit',time:'2026-05-01T20:30:00Z',detail:{name:key},before:{entries:legacy.entries}}]};
 }
 const report=model.compactHistory(legacy);
 assert.deepEqual(report.retained,[]);
 assert.deepEqual(model.evaluate(source,report.book,today),model.evaluate(source,legacy,today));
 assert.deepEqual(model.compactHistory(report.book).book,report.book);
 assert.deepEqual(report.book.history.map(e=>e.detail),legacy.history.map(e=>e.detail));
 assert.deepEqual(report.book.history.map(e=>e.time),legacy.history.map(e=>e.time));
 assert.ok(JSON.stringify(report.book).length<JSON.stringify(legacy).length/4);
 let actual=report.book, expected=legacy;
 while(expected.history.some(model.undoable)){
  actual=model.undo(actual,today);
  expected=model.undo(expected,today);
  assert.deepEqual(actual.entries,expected.entries);
  assert.deepEqual(actual.rules,expected.rules);
 }
});

test('ambiguous legacy rows and already reversed snapshots remain available verbatim',()=>{
 const history=[{title:'Reversed change',before:{entries:[]},undone:true},
  {title:'Legacy duplicate rule',before:{rules:[rule,rule]}}];
 const book={entries:[],rules:[rule],history};
 const report=model.compactHistory(book);
 assert.deepEqual(report.retained,[0,1]);
 assert.deepEqual(report.book,book);
});
