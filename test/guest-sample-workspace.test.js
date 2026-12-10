'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');

const source = name => readFileSync(join(__dirname,'..','scripts',name+'.txt'),'utf8');
const recovery = source('guest-recovery-core').replace('/* recovery-storage */',()=>source('guest-recovery-storage'));
const budget = source('guest-workspace-runtime').split('function guestEmpty()')[0];
const tax = source('guest-tax-center').split("document.addEventListener('DOMContentLoaded'")[0];
const runtime = [source('guest-commute-model'),source('guest-fuel-travel-model'),recovery,budget,
  source('guest-sample-workspace'),tax,'({guestFullSample,guestRecovery,guestTaxBreakdown,guestTaxRecords})'].join('\n');

function fixture(today) {
  return runInNewContext(runtime,{
    day:()=>today,
    plusDays:(date,days)=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10),
    defaults:{},structuredClone
  });
}

test('full sample records validate together and preserve deterministic identifiers',()=>{
  for(const today of ['2026-12-09','2027-01-01','2028-02-29']){
    const {guestFullSample,guestRecovery,guestTaxBreakdown,guestTaxRecords}=fixture(today);
    const data=guestFullSample();
    const records=Object.fromEntries(guestRecovery.keys.map(key=>[key,Object.hasOwn(data,key)?JSON.stringify(data[key]):null]));
    const validation=guestRecovery.validate(records);
    assert.equal(validation.issues.length,0);
    assert.equal(validation.warnings.length,0);
    assert.equal(JSON.stringify(guestFullSample()),JSON.stringify(data));
    assert.equal(data.budget.balance,2840);
    const checks=guestTaxRecords(data.budget).filter(pay=>pay.status==='received');
    assert.ok(checks.some(pay=>!pay.taxBreakdown));
    assert.ok(checks.filter(pay=>pay.taxBreakdown).every(pay=>guestTaxBreakdown(pay)));
    assert.equal(data.budget.manualTransactions.filter(transaction=>transaction.source==='returns-refund').length,1);
  }
});
