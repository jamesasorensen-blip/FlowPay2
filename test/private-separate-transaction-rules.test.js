'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const m=require('../scripts/private-banking-model.js');
const budget=()=>({bankAccountId:'checking',balance:200,bills:[],bankDecisions:[],manualTransactions:[]});
const tx=(id,extra={})=>({id,amount:20,transaction_date:'2027-01-02',account_id:'checking',currency:'USD',pending:false,merchant_name:'Food Lion',description:'Food Lion #123',...extra});
const decision=(t,extra={})=>({bankId:t.id,signature:m.signature(t),kind:'separate',cash:'included',...extra});
const table=rows=>new Map(rows.map(t=>[t.id,t]));
test('one separate Food Lion confirmation covers old, current and future posted purchases without double counting',()=>{
  const b=budget(), one=tx('one'), old=tx('old',{amount:42,transaction_date:'2026-12-11'}),
    two=tx('two',{amount:3.4,merchant_name:'FOOD LION',description:'Food Lion #987'}),
    future=tx('future',{amount:57,transaction_date:'2027-02-02'});
  assert.equal(m.setSeparateRule(b,one),true);
  b.bankDecisions.push(decision(one,{rememberSeparate:true}));
  const auto=m.automaticMatches(b,[one,old,two]);
  assert.deepEqual(auto.map(d=>[d.bankId,d.kind,d.cash]),[['old','separate','included'],['two','separate','included']]);
  b.bankDecisions.push(...auto);
  const reload=JSON.parse(JSON.stringify(b));
  const next=m.automaticMatches(reload,[one,old,two,future]);
  assert.deepEqual(next.map(d=>d.bankId),['future']);
  reload.bankDecisions.push(...next);
  for(const t of [one,old,two,future]){
    const match=m.latest(reload.bankDecisions).get(t.id);
    assert.equal(m.validDecision(match,t,reload),true);
    assert.equal(m.transactionMatchesFilter(t,match,reload,'review'),false);
  }
  assert.equal(m.cashEstimate(reload,table([one,old,two,future])),200);
  assert.deepEqual(m.automaticMatches(reload,[one,old,two,future]),[]);
});
test('only exact accounts, direction, posted USD and merchant identifiers are eligible',()=>{
  const b=budget(), a=tx('a');m.setSeparateRule(b,a);
  const variations=[
    {account_id:'other'},{amount:-20},{pending:true},{currency:'CAD'},{amount:0},{transaction_date:'not a date'},
    {merchant_name:'Food Lion Cafe'}, {merchant_name:'Different Shop'}];
  const candidates=variations.map((extra,i)=>tx(String(i),extra));
  assert.deepEqual(m.automaticMatches(b,candidates),[]);
  const same=tx('same',{merchant_name:'food-lion',description:'new branch'});
  assert.equal(m.automaticMatches(b,[same])[0].kind,'separate');
  const deposit=tx('deposit',{amount:-50,merchant_name:'Employer Distribution'});
  m.setSeparateRule(b,deposit);
  assert.equal(m.automaticMatches(b,[tx('later',{amount:-65,merchant_name:'Employer Distribution'})])[0].kind,'separate');
});
test('stable bank description fallback and aliases work; generic descriptions do not',()=>{
  const b=budget(), seed=tx('a');m.setSeparateRule(b,seed);
  const alias=tx('alias',{merchant_name:null});
  assert.equal(m.automaticMatches(b,[alias])[0].kind,'separate');
  assert.deepEqual(m.automaticMatches(b,[tx('other',{merchant_name:'Another Store'})]),[]);
  const missing=tx('missing',{merchant_name:'',description:'Independent bookstore terminal'});
  assert.equal(m.setSeparateRule(b,missing),true);
  assert.equal(m.automaticMatches(b,[tx('same',{merchant_name:null,description:'INDEPENDENT BOOKSTORE TERMINAL',amount:9})])[0].kind,'separate');
  assert.equal(m.automaticMatches(b,[tx('named',{merchant_name:'Independent Bookstore',description:'INDEPENDENT BOOKSTORE TERMINAL'})])[0].kind,'separate');
  for(const description of ['Card purchase','POS debit 1234','Zelle transfer','Cash deposit','Payment','ACH debit']){
    assert.equal(m.separateRuleKey(tx('generic',{merchant_name:null,description})), '');
    assert.equal(m.setSeparateRule(b,tx('generic',{merchant_name:null,description})), false);
  }
});
test('prior explicitly confirmed separate transactions teach rules; opt-out, stop remembering and undo stay respected',()=>{
  const b=budget(), seed=tx('seed'), other=tx('other'), future=tx('future');
  b.bankDecisions=[decision(seed)];
  assert.equal(m.separateRules(b).length,1);
  const auto=m.automaticMatches(b,[seed,other])[0];
  b.bankDecisions.push(auto);
  assert.equal(m.validDecision(auto,other,b),true);
  m.disableSeparateRule(b,m.separateRuleKey(seed));
  const reload=JSON.parse(JSON.stringify(b));
  assert.equal(m.separateRules(reload).length,0);
  assert.equal(m.validDecision(auto,other,reload),false);
  assert.equal(m.validDecision(reload.bankDecisions[0],seed,reload),true);
  assert.deepEqual(m.automaticMatches(reload,[seed,other,future]),[{bankId:'other',kind:'review'}]);
  const one=budget();one.bankDecisions=[decision(seed,{rememberSeparate:false})];
  assert.deepEqual(m.automaticMatches(one,[other]),[]);
  m.setSeparateRule(one,seed);
  one.bankDecisions.push({bankId:other.id,kind:'undo'});
  assert.deepEqual(m.automaticMatches(one,[other]),[]);
});
test('explicit manual matches, ambiguous manual matches and recurring bill conflicts remain protected',()=>{
  const b=budget(), seed=tx('seed'), next=tx('next');
  m.setSeparateRule(b,seed);
  b.manualTransactions=[{id:'manual',bankAccountId:'checking',type:'expense',amount:20,date:'2027-01-02',name:'Food Lion'}];
  assert.equal(m.automaticMatches(b,[next])[0].kind,'manual');
  assert.deepEqual(m.automaticMatches(b,[next,tx('same')]),[]);
  b.manualTransactions=[];
  const bill=tx('bill',{transaction_date:'2026-12-02',description:'Food Lion recurring charge'});
  b.bills=[{id:'known',name:'Known bill',frequency:'monthly',dueDate:'2026-12-02',amount:20}];
  b.bankDecisions=[{bankId:bill.id,kind:'bill',complete:true,target:'known|2026-12-02',signature:m.signature(bill)}];
  assert.deepEqual(m.automaticMatches(b,[bill,next]),[]);
  const alias=tx('alias',{merchant_name:null,description:'Food Lion recurring charge'});
  m.setSeparateRule(b,alias);
  assert.deepEqual(m.automaticMatches(b,[alias]),[]);
});
test('existing purchase rules remain compatible and separate rules have priority for new transactions',()=>{
  const b=budget(), seed=tx('seed'), next=tx('next');m.setPurchaseRule(b,seed,true);
  assert.equal(m.automaticMatches(b,[next])[0].kind,'purchase');
  m.setSeparateRule(b,seed);
  assert.equal(m.automaticMatches(b,[next])[0].kind,'separate');
});
