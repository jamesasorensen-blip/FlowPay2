const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

function period() {
  const state = {
    bills: ['late', 'paid', 'split'].map((id,i) => ({
      id, name:id, amount:100, frequency:'monthly', dueDate:'2026-12-'+(14+i)
    })),
    paidOccurrences:['paid|2026-12-15'],
    manualTransactions:[{source:'debt-payment', billKey:'split|2026-12-16', billAllocation:2500}],
    paychecks:['actual','received','potential','actual'].map((status,i) => ({
      status, name:status, amount:200, date:'2026-12-16', taxOnly:i===3
    }))
  };
  const context = vm.createContext({
    state, day:()=> '2026-12-15', num:Number, effectiveBalance:()=>50,
    plusDays:(key,n)=>new Date(Date.parse(key)+n*86400000).toISOString().slice(0,10),
    occurrences:(bill,start,end)=>bill.dueDate>=start && bill.dueDate<=end
      ? [{bill,date:bill.dueDate,key:bill.id+'|'+bill.dueDate}] : [],
    isPaid:o=>state.paidOccurrences.includes(o.key)
  });
  for (const file of ['guest-financial-accuracy','guest-calendar'])
    vm.runInContext(readFileSync('scripts/'+file+'.txt','utf8'),context);
  context.billsBetween=(start,end)=>state.bills.flatMap(b=>context.occurrences(b,start,end));
  return context.guestCalendarPeriod('2026-12-01','2026-12-31');
}

test('guest calendar separates upcoming obligations from overdue balances and applied payments',()=>{
  const data=period();
  assert.equal(data.bills,75);
  assert.equal(data.balances.get('2026-12-14'),undefined);
  assert.equal(data.balances.get('2026-12-15'),-50);
  assert.equal(data.events.get('2026-12-15')[0].status,'Paid');
  assert.equal(data.events.get('2026-12-16')[0].amount,75);
});

test('guest calendar counts only forecast income and preserves distinct deposit statuses',()=>{
  const data=period();
  assert.equal(data.income,200);
  assert.equal(data.balances.get('2026-12-31'),75);
  assert.deepEqual(Array.from(data.events.get('2026-12-16'),e=>e.kind),
    ['bill','expected','received','possible']);
});
