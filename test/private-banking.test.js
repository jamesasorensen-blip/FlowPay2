'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {Script, runInNewContext} = require('node:vm');
const configure = require('../private-banking.cjs');
const model = require('../scripts/private-banking-model.js');

const config = {
  FLOWPAY_FULL_GUEST_STAGING:'true',
  FLOWPAY_BANKING_ORIGIN:'https://guest-staging.example',
  FLOWPAY_BANKING_API:'https://worker.example',
  FLOWPAY_BANKING_SUPABASE_URL:'https://staging.supabase.co',
  FLOWPAY_BANKING_SUPABASE_KEY:'sb_publishable_sample'
};
function transaction(fields = {}) {
  return {id:'bank-purchase', account_id:'checking', currency:'USD', amount:25,
    merchant_name:'Shop', description:'Card purchase', transaction_date:'2026-12-10', pending:0, ...fields};
}
const manual = {id:'manual-purchase', bankAccountId:'checking', amount:25,
  name:'Shop', type:'expense', date:'2026-12-10'};
const date = '2026-12-10T18:00:00.000Z';
const budget = {balance:175, bankAccountId:'checking',
  manualBalanceAt:'2026-12-10T17:00:00.000Z', manualTransactions:[manual]};
const table = (...records) => new Map(records.map(record => [record.id, record]));
function decision(tx, fields = {}) {
  return {bankId:tx.id, kind:'separate', signature:model.signature(tx), cash:'apply', at:date, ...fields};
}

test('private UI is explicitly staging-only and compiled separately from the guest document', () => {
  assert.equal(configure({}),null);
  assert.throws(() => configure({...config,FLOWPAY_BANKING_ORIGIN:'https://flowpay-6aay.onrender.com'}));
  const guest = readFileSync('guest-demo.html','utf8');
  assert.doesNotMatch(guest,/private-banking|staging\.supabase\.co/);
  const page = configure(config);
  const {html,csp} = page.document();
  assert.match(csp,/connect-src https:\/\/worker\.example https:\/\/staging\.supabase\.co https:\/\/production\.plaid\.com/);
  assert.match(csp,/connect-src [^;]+ https:\/\/guest-staging\.example\/flowpay-version\.json;/);
  assert.match(csp,/script-src 'self' 'nonce-[^']+' https:\/\/cdn\.plaid\.com\/link\/v2\/stable\/link-initialize\.js;/);
  assert.match(csp,/frame-src https:\/\/cdn\.plaid\.com;/);
  assert.match(csp,/frame-ancestors 'none'/);
  assert.doesNotMatch(csp,/connect-src[^;]*'self'/);
  assert.doesNotMatch(csp,/unsafe-eval|\*\.plaid\.com|script-src[^;]*unsafe-inline/);
  assert.notEqual(page.document().csp,csp);
  assert.doesNotMatch(html,/http-equiv="Content-Security-Policy"|guest-fuel-averages\.html|tailwind\.config/);
  const tags = [...html.matchAll(/<script\b([^>]*)>/gi)];
  const nonce = csp.match(/'nonce-([^']+)'/)[1];
  assert.ok(tags.length > 5 && tags.every(([,attrs]) => attrs.includes(`nonce="${nonce}"`)));
  assert.deepEqual([...html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)="(\/[^"]+)"/gi)].map(match => match[1]), [
    '/private-assets/css/tailwind.css','/private-assets/css/icons.css','/private-assets/chart.js',
    '/private-app.webmanifest','/private-assets/supabase.js','/private-banking-model.js','/private-banking.js'
  ]);
  assert.doesNotMatch(html,/<script\b[^>]*src="https?:/i);
  assert.match(guest,/cdn\.tailwindcss\.com/);
  assert.match(html,/privateStorage=privateMemoryStorage/);
  assert.match(html,/loadGuestBudget\(\).*\|\|guestEmpty\(\)/);
  assert.match(html,/if\(withSample\)return;/);
  for (const [,script] of html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)) {
    new Script(script);
  }
});

test('Docker context keeps private settings out and includes the locked asset build inputs', () => {
  const ignore = readFileSync('.dockerignore','utf8');
  for (const entry of ['**/.env','**/.env.*','**/.dev.vars','**/.dev.vars.*','**/wrangler*.local.toml','**/.npmrc','**/.wrangler']) {
    assert.ok(ignore.split(/\r?\n/).includes(entry),entry);
  }
  assert.doesNotMatch(ignore,/^package-lock\.json$/m);
  const dockerfile = readFileSync('Dockerfile','utf8');
  assert.match(dockerfile,/COPY package\.json package-lock\.json/);
  assert.match(dockerfile,/npm ci/);
  assert.match(dockerfile,/npm run build:private-assets/);
  assert.match(dockerfile,/COPY scripts\/guest-update\.txt \.\/scripts\//);
});

test('only unique same-account posted purchases with matching direction, amount and description reconcile automatically', () => {
  const bank = transaction();
  assert.equal(model.automaticMatches(budget,[bank])[0].target,manual.id);
  for (const invalid of [
    {pending:1},{amount:-25},{merchant_name:'Someone else'},{transaction_date:'2026-12-02'},
    {account_id:'savings'},{currency:'CAD'}
  ]) assert.deepEqual(model.automaticMatches(budget,[transaction(invalid)]),[]);
  assert.deepEqual(model.automaticMatches(budget,[bank,transaction({id:'identical-second'})]),[]);
  assert.deepEqual(model.automaticMatches({...budget,bankDecisions:model.automaticMatches(budget,[bank])},
    [bank,transaction({id:'identical-second'})]),[{bankId:bank.id,kind:'review'}]);
  assert.deepEqual(model.automaticMatches({...budget,manualTransactions:[manual,{...manual,id:'manual-2'}]},[bank]),[]);
});

test('manual expenses and delayed deposits or balance updates never replay cash without confirmation', () => {
  const bank = transaction();
  const matched = model.automaticMatches(budget,[bank]);
  assert.equal(model.cashEstimate({...budget,bankDecisions:matched},table(bank)),175);
  const pending = transaction({id:'pending',pending:1,amount:24});
  assert.equal(model.cashEstimate(budget,table(pending)),175);
  const after = {...budget,bankDecisions:[decision(bank)]};
  assert.equal(model.cashEstimate(after,table(bank)),150);
  assert.equal(model.cashEstimate({...after,manualBalanceAt:'2026-12-11T12:00:00Z'},table(bank)),175);
  assert.equal(model.cashEstimate({...after,bankAnchor:{amount:160,manualBalance:175,at:'2026-12-11T12:00:00Z'}},table(bank)),160);
  assert.equal(model.cashEstimate(after,table(transaction({amount:26}))),175);
  assert.equal(model.cashEstimate(after,table()),175);
  assert.equal(model.cashEstimate({...after,bankDecisions:[...after.bankDecisions,{bankId:bank.id,kind:'undo'}]},table(bank)),175);
});

test('pending replacement and observed balances remain separate until a posted record is confirmed', () => {
  const pending = transaction({id:'pending',pending:1});
  const posted = transaction({id:'posted',pending_transaction_id:'pending',amount:27});
  const anchored = {...budget,bankAnchor:{amount:173,manualBalance:175,at:budget.manualBalanceAt}};
  assert.equal(model.cashEstimate({...anchored,bankDecisions:[decision(pending)]},table(pending)),173);
  assert.equal(model.cashEstimate({...anchored,bankDecisions:[decision(pending)]},table(posted)),173);
  assert.equal(model.cashEstimate({...anchored,bankDecisions:[decision(posted,{cash:'included'})]},table(posted)),173);
});

test('existing calculation reserves remaining bills, excludes matched received income, and recalculates immediately', () => {
  const {html} = configure(config);
  const calculation = html.slice(html.indexOf('function nextPayDate(asOf'),html.indexOf('function guestSameIncome('));
  const b = {...budget, savingsGoal:20, essentialSpending:10, emergencyBuffer:15, pendingTransactions:0,
    includedNextMonthBillIds:[], paychecks:[]};
  const bill = {id:'rent',amount:60};
  const occurrence = {key:'rent|2026-12-11',date:'2026-12-11',bill};
  const payment = transaction({id:'rent-payment',amount:45});
  const paycheck = transaction({id:'employer',amount:-30});
  b.bills = [bill];
  b.paychecks = [{id:'salary',status:'actual',date:'2026-12-11',amount:20}];
  const banks = table(payment,paycheck);
  const allocations = () => model.validDecision(model.latest(b.bankDecisions).get(payment.id),payment,b) ? 4500 : 0;
  const context = {
    state:b, day:()=> '2026-12-10', monthKey:s=>s.slice(0,7), plusDays:()=> '2027-01-09',
    plusMonths:()=> '2027-01-10', unpaidMonth:()=>[], guestOpenBills:()=>[occurrence],
    guestBillAllocations:allocations, guestBillRemaining:(o,paid)=>model.cents(o.bill.amount)-paid,
    guestCents:model.cents, selectedBankBalance:()=>null,
    guestIncomeProjection:p=>!model.validDecision(model.latest(b.bankDecisions).get(paycheck.id),paycheck,b),
    window:{privateEstimatedBalance:true}, effectiveBalance:()=>model.cashEstimate(b,banks)
  };
  runInNewContext(calculation,context);
  assert.equal(context.safeBreakdown().safe,70);
  b.bankDecisions = [decision(payment,{kind:'bill',target:occurrence.key}),decision(paycheck,{kind:'paycheck',target:'salary'})];
  assert.equal(context.nextPayDate(),'2027-01-09');
  assert.equal(context.safeBreakdown().safe,100);
  b.bankDecisions.push({bankId:paycheck.id,kind:'undo'});
  assert.equal(context.safeBreakdown().safe,70);
  b.paychecks[0].status='received';
  b.balance+=30;
  b.bankDecisions.push(decision(paycheck,{kind:'paycheck',target:'salary'}));
  assert.equal(context.safeBreakdown().safe,100);
});

test('available funds prefer the selected cached bank balance without replaying recent activity', () => {
  const bank = {id:'checking',type:'depository',currency:'USD',current_balance:275,available_balance:140};
  const second = {...bank,id:'savings',available_balance:999};
  const legacy = {...budget,bankAnchor:{amount:275,manualBalance:175,at:budget.manualBalanceAt}};
  assert.equal(model.availableFunds(legacy,table(),[second,bank]),140);
  assert.equal(model.availableFunds(legacy,table(),[{...bank,available_balance:0}]),0);
  assert.equal(model.availableFunds(legacy,table(),[{...bank,available_balance:-10}]),-10);
  assert.equal(model.availableFunds(legacy,table(),[{...bank,available_balance:null}]),275);
  assert.equal(model.availableFunds({...legacy,bankBalanceMode:'manual'},table(),[bank]),275);
  assert.equal(model.availableFunds({balance:100},table(),[bank,second]),100);
  assert.equal(model.availableFunds({balance:100},table(),[bank]),140);
  assert.equal(model.availableFunds({...legacy,balance:200},table(transaction()),[bank]),140);
});
