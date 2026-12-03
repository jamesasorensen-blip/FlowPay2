'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('guest-demo.html','utf8');
const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const run=(c,s)=>vm.runInContext(s,c);
function fixture(saved={}){
 const map=new Map(Object.entries({'flowpay_guest_v2:budget':'{"balance":400,"savingsGoal":200}',...saved}));
 const localStorage={getItem:k=>map.get(k)??null,setItem(k,v){map.set(k,v);},removeItem:k=>map.delete(k)};
 const node={textContent:''};
 const context=vm.createContext({localStorage,window:{addEventListener(){}},document:{addEventListener(){},getElementById:()=>node},
  structuredClone,Intl,Date,crypto:require('node:crypto').webcrypto});
 run(context,scripts[0]);
 run(context,scripts.find(s=>s.includes('const defaults=')));
 run(context,scripts.find(s=>s.includes('function guestSample()')).split("document.addEventListener('DOMContentLoaded'")[0]);
 run(context,'toast=()=>{};render=()=>{};loadGuestBudget();');
 return {context,localStorage,map};
}

test('a failed settings save restores displayed values and preserves budget bytes',()=>{
 const {context,localStorage,map}=fixture();
 const key='flowpay_guest_v2:budget', before=map.get(key), put=localStorage.setItem;
 localStorage.setItem=(k,v)=>{if(k===key)throw Error('Quota');put(k,v);};
 assert.equal(run(context,'state.savingsGoal=950; change()'),false);
 assert.equal(run(context,'state.savingsGoal'),200);
 assert.equal(map.get(key),before);
});

test('a stale tab cannot show its unsaved changes as committed',()=>{
 const {context,map}=fixture();
 const key='flowpay_guest_v2:budget';
 map.set(key,'{"balance":900,"savingsGoal":600}');
 assert.equal(run(context,'state.balance=100; change()'),false);
 assert.equal(run(context,'state.balance'),400);
 assert.equal(map.get(key),'{"balance":900,"savingsGoal":600}');
});

test('bill deletion recognizes existing debt links without modifying either record',()=>{
 const {context,map}=fixture({'flowpay_guest_v2:credit-debt-v1':'{"accounts":[{"billId":"bill"}]}'});
 const before=JSON.stringify([...map]);
 assert.equal(run(context,"guestBillHasLinkedDebt('bill')"),true);
 assert.equal(run(context,"guestBillHasLinkedDebt('unlinked')"),false);
 assert.equal(JSON.stringify([...map]),before);
});

test('indexed paid occurrences retain old month-day matching and exact weekly matching',()=>{
 const {context}=fixture();
 const rows=run(context,`
 state.bills=[{id:'monthly',dueDate:'2028-02-29',frequency:'monthly',amount:10},
 {id:'weekly',dueDate:'2028-02-22',frequency:'weekly',amount:2}];
 state.paidOccurrences=['monthly|2028-02-10',{key:'weekly|2028-02-22'},'weekly|2028-02-23'];
 guestOpenBills('2028-02-29').map(row=>row.key).join(',')
 `);
 assert.equal(rows,'weekly|2028-02-29');
});


test('manual activity initially renders the latest batch without changing record order in storage',()=>{
 const {context}=fixture();
 const result=run(context,`
 const rows=Array.from({length:10000},(_,id)=>({id}));
 const latest=guestRecentTransactions(rows);
 const older=guestRecentTransactions(rows,200);
 JSON.stringify([latest.length,latest[0].id,older.at(-1).id,rows[0].id,rows.at(-1).id]);
 `);
 assert.deepEqual(JSON.parse(result),[100,9999,9800,0,9999]);
});

test('linked postings roll back both records when the module write fails after the budget write',()=>{
 const module='credit-debt-v1', full='flowpay_guest_v2:'+module, budgetKey='flowpay_guest_v2:budget';
 const {context,localStorage,map}=fixture({[full]:'{"accounts":[]}'});
 const before=map.get(budgetKey), oldModule=map.get(full);
 const set=localStorage.setItem;
 localStorage.setItem=(k,v)=>{if(k===full&&v!==oldModule)throw Error('Quota');set(k,v);};
 assert.throws(()=>run(context,"guestCommitLinkedBudget({...state,balance:370},'credit-debt-v1','{\"accounts\":[]}', '{\"accounts\":[1]}')"),/Original workspace/);
 assert.equal(map.get(budgetKey),before);
 assert.equal(map.get(full),oldModule);
 assert.equal(run(context,'state.balance'),400);
 assert.equal(map.has('flowpay_guest_v2:recovery-journal-v1'),false);
 localStorage.setItem=set;
 run(context,"guestCommitLinkedBudget({...state,balance:370},'credit-debt-v1','{\"accounts\":[]}', '{\"accounts\":[1]}')");
 assert.equal(run(context,'state.balance'),370);
 assert.equal(JSON.parse(map.get(budgetKey)).balance,370);
 assert.equal(map.get(full),'{"accounts":[1]}');
});

test('the guest build exposes focus, reduced motion and accessible save notices',()=>{
 assert.match(html,/button:focus-visible/);
 assert.match(html,/prefers-reduced-motion:reduce/);
 assert.match(html,/setAttribute\('role',error\?'alert':'status'\)/);
});

test('transaction correction uses one labelled dialog and keeps linked entries protected',()=>{
 assert.match(html,/editor\.id='guest-transaction-editor'/);
 assert.match(html,/editor\.setAttribute\('aria-labelledby','guest-transaction-editor-title'\)/);
 assert.match(html,/save\.disabled=remove\.disabled=protectedRecord/);
 assert.doesNotMatch(html,/Type EDIT to correct it|prompt\('Amount',String\(tx\.amount\)/);
});

test('quota failure in the optional legacy autosave copy leaves an ordinary valid budget write available',()=>{
 const {context,localStorage,map}=fixture();
 const put=localStorage.setItem;
 localStorage.setItem=(key,value)=>{
  if(key==='flowpay_guest_v2:autosave-backup')throw Object.assign(Error('Quota'),{name:'QuotaExceededError'});
  put(key,value);
 };
 assert.equal(run(context,'state.savingsGoal=123; change()'),true);
 assert.equal(JSON.parse(map.get('flowpay_guest_v2:budget')).savingsGoal,123);
});

test('debt accounts archive their history instead of deleting the account',()=>{
 assert.match(html,/Archive account/);
 assert.match(html,/archived:true/);
 assert.doesNotMatch(html,/Delete account',\(\)=>remove\('accounts'/);
});
