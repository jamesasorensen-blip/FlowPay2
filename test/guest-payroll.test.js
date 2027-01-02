'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const path = require('node:path');
const script = name => readFileSync(path.join(__dirname,'..','scripts',name),'utf8');
const model = runInNewContext(script('guest-payroll-model.txt')+'\nguestPayroll');
const data = {year:2026,frequency:'weekly',regular:1000,state:{code:'NC'}};

test('2026 Worksheet 1A separates federal, NC and FICA using paycheck frequency',()=>{
  const result=model.calculate(data);
  assert.equal(result.federal,7808);
  assert.equal(result.state,3100);
  assert.equal(result.socialSecurity,6200);
  assert.equal(result.medicare,1450);
  assert.equal(result.net,81442);
  const frequencies=[['biweekly',2000,15615,6200],['semimonthly',2000,14917,6000],['monthly',4000,29833,12000]];
  for(const [frequency,regular,federal,state] of frequencies){
    const check=model.calculate({...data,frequency,regular});
    assert.equal(check.federal,federal,frequency);
    assert.equal(check.state,state,frequency);
  }
});

test('official 15-T annual percentage rows and Step 2 checkbox for each filing status',()=>{
  // Each taxable dollar amount annualizes to the selected 15-T lower bound
  // after Worksheet 1A subtracts the applicable standard adjustment.
  for(const [filing,regular,annualBase] of [['single',66500,5800],['joint',133000,11600],['head',91600,7740]]){
    const check=model.calculate({...data,frequency:'monthly',regular:Number((regular/12).toFixed(2)),
      federal:{filing},state:{code:'TX'}});
    assert.ok(Math.abs(check.federal-Math.round(annualBase*100/12))<=1);
  }
  assert.equal(model.calculate({...data,federal:{filing:'single',multiple:true}}).federal,13510);
  assert.equal(model.calculate({...data,federal:{filing:'joint',multiple:true}}).federal,7808);
  assert.equal(model.calculate({...data,federal:{filing:'head',multiple:true}}).federal,10065);
  const adjusted=model.calculate({...data,federal:{credits:2600,income:5200,deductions:2600,extra:20}});
  assert.equal(adjusted.federal,5408);
});

test('NC-30 official weekly example, independent exemptions and manual state fallback',()=>{
  assert.equal(model.calculate({...data,regular:450,state:{code:'NC',allowances:2}}).state,400);
  assert.equal(model.calculate({...data,state:{code:'NC',filing:'head',extra:10}}).state,3600);
  assert.equal(model.calculate({...data,federal:{exempt:true}}).state,3100);
  const exempt=model.calculate({...data,federal:{exempt:true},state:{code:'NC',exempt:true}});
  assert.equal(exempt.federal,0);
  assert.equal(exempt.state,0);
  assert.equal(exempt.socialSecurity,6200);
  assert.equal(exempt.medicare,1450);
  for(const code of model.noWageTax)assert.equal(model.calculate({...data,state:{code}}).state,0);
  assert.throws(()=>model.calculate({...data,state:{code:'NY'}}),/employer/);
  assert.equal(model.calculate({...data,state:{code:'NY',manual:35.77}}).state,3577);
});

test('pre-tax deductions apply to the configured bases and stay separate from other deductions',()=>{
  const check=model.calculate({...data,preTax:[{amount:100,federal:true,state:true},
    {amount:50,federal:true,state:true,socialSecurity:true,medicare:true}],otherDeductions:20});
  assert.equal(check.basis.federal,85000);
  assert.equal(check.basis.state,85000);
  assert.equal(check.basis.socialSecurity,95000);
  assert.equal(check.basis.medicare,95000);
  assert.equal(check.socialSecurity,5890);
  assert.equal(check.medicare,1378);
  assert.equal(check.preTax,15000);
  assert.equal(check.postTax,2000);
  assert.equal(check.net,check.gross-check.preTax-check.postTax-check.withholding);
});

test('Social Security and Additional Medicare account for separate employer YTD bases',()=>{
  const crossing=model.calculate({...data,ytd:{socialSecurity:184000,medicare:199500}});
  assert.equal(crossing.socialSecurity,3100);
  assert.equal(crossing.medicare,1450);
  assert.equal(crossing.additionalMedicare,450);
  const excess=model.calculate({...data,regular:500000,ytd:{socialSecurity:184500,medicare:200000}});
  assert.equal(excess.socialSecurity,0);
  assert.equal(excess.additionalMedicare,450000);
  assert.ok(excess.federal>0);
});

test('Pub. 15 supplemental examples, aggregate separate bonuses and the mandatory excess rate',()=>{
  const input={...data,frequency:'monthly',regular:2000,state:{code:'TX'}};
  const regular=model.calculate(input);
  const flat=model.calculate({...input,supplemental:1000,method:'flat',federal:{flatEligible:true}});
  assert.equal(flat.federal-regular.federal,22000); // Pub. 15 section 7, Example 3.
  assert.throws(()=>model.calculate({...input,supplemental:1000,method:'flat'}),/Confirm regular/);
  const combined=model.calculate({...input,supplemental:1000});
  const prior=model.calculate({...input,regular:0,supplemental:1000,method:'prior',
    prior:{federalWages:2000,federalWithheld:regular.federal/100}});
  assert.equal(prior.federal+regular.federal,combined.federal);
  assert.equal(prior.gross,100000);
  const mandatory=model.calculate({...input,regular:0,supplemental:2000,method:'flat',
    federal:{flatEligible:true},ytd:{supplemental:999000}});
  assert.equal(mandatory.federal,59000);
});

test('determines overtime independently for uneven workweeks, multiple rates and premiums',()=>{
  const result=model.payByWeek([{rows:[{rate:20,hours:30}]},{bonus:60,rows:[
    {rate:20,hours:35,shift:2},{rate:30,hours:15}]}],'statutory');
  assert.equal(result.hours,80);
  assert.equal(result.regular,175000);
  assert.equal(result.other,13000);
  assert.equal(result.overtime,12800);
  const contract=model.payByWeek([{rows:[{rate:20,hours:20,overtime:5,double:2,shift:2}]}],'contract',1.75);
  assert.equal(contract.overtime,19250);
  assert.equal(contract.double,8800);
  assert.equal(contract.other,4000);
});

test('weekly and biweekly comparison carries YTD forward and reports uneven check differences',()=>{
  const uneven=model.compare(400,1600,data);
  assert.equal(uneven.firstCheck.federal,904);
  assert.equal(uneven.secondCheck.federal,18219);
  assert.equal(uneven.biweekly.federal,15615);
  assert.equal(uneven.difference,3408);
  const equal=model.compare(1000,1000,{...data,ytd:{socialSecurity:183000,medicare:198500}});
  assert.equal(equal.firstCheck.socialSecurity+equal.secondCheck.socialSecurity,equal.biweekly.socialSecurity);
  assert.equal(equal.secondCheck.additionalMedicare,450);
  assert.ok(Math.abs(equal.difference)<=1);
});

test('zero income, invalid amounts and tax-year transitions do not invent taxes or rates',()=>{
  const zero=model.calculate({...data,regular:0,federal:{extra:100},state:{code:'NC',extra:50}});
  assert.equal(zero.net,0);
  assert.equal(zero.withholding,0);
  assert.equal(zero.rate,null);
  assert.throws(()=>model.calculate({...data,regular:123.456}),/decimal/);
  assert.throws(()=>model.calculate({...data,year:2028}),/support 2026 and 2027/);
  assert.throws(()=>model.calculate({...data,year:2025}),/support 2026 and 2027/);
  assert.throws(()=>model.calculate({...data,preTax:[{amount:1100,federal:true}]}),/fit the wages/);
});

test('legacy paychecks and the new withholding breakdown round-trip in the same guest backup',async()=>{
  const source=script('guest-recovery-core.txt')
    .replace('/* recovery-storage */',()=>script('guest-recovery-storage.txt'));
  const recovery=runInNewContext(source+'\nguestRecovery',{
    crypto:globalThis.crypto,TextEncoder,TextDecoder,btoa,atob
  });
  const records=Object.fromEntries(recovery.keys.map(key=>[key,null]));
  const older={id:'legacy',name:'Legacy estimate',date:'2026-11-27',status:'actual',amount:234.56};
  const result=model.calculate(data);
  const current={id:'current',name:'Current estimate',date:'2026-12-08',status:'potential',amount:result.net/100,
    taxBreakdown:{gross:result.gross,federal:result.federal,stateTax:result.state,socialSecurity:result.socialSecurity,
      medicare:result.medicare+result.additionalMedicare,other:result.preTax+result.postTax},
    withholding:{year:2026,frequency:'weekly',state:'NC'}};
  records.budget=JSON.stringify({balance:500,paychecks:[older,current]});
  const decoded=await recovery.decode(await recovery.encode(records,'','1.0.0'));
  assert.equal(decoded.records.budget,records.budget);
});

test('employer profiles reuse confirmed settings without carrying per-paycheck values',()=>{
  const preferences=runInNewContext(script('guest-payroll-preferences.txt')+'\nguestPayrollPreferences');
  const budget={paychecks:[{id:'legacy',amount:234.56}],bills:[{id:'rent',amount:500}],balance:600};
  const original=structuredClone(budget);
  budget.payrollPreferences=preferences.save(budget,'employer',{
    rate:'25',state:'NC',frequency:'biweekly',retirement:'100',bonus:'500',manualState:'50',ytdSS:'1234'
  },'First Employer');
  budget.payrollPreferences=preferences.save(budget,'tax',{filing:'joint',multiple:true,extra:'10',ytdMed:'200'});
  budget.payrollPreferences=preferences.save(budget,'employer',{rate:'40',state:'TX',frequency:'weekly'},'Second Employer');
  const restored=preferences.read(JSON.parse(JSON.stringify(budget)));
  const plain=JSON.parse(JSON.stringify(restored));
  assert.deepEqual(plain,{
    tax:{filing:'joint',multiple:true,extra:'10'},
    employers:[
      {name:'First Employer',settings:{frequency:'biweekly',state:'NC',rate:'25',retirement:'100'}},
      {name:'Second Employer',settings:{frequency:'weekly',state:'TX',rate:'40'}}
    ],
    lastEmployer:'Second Employer'
  });
  const updated=preferences.save(budget,'employer',{rate:'30'},' first  employer ');
  assert.equal(updated.employers.length,2);
  assert.equal(updated.employers.find(profile=>preferences.key(profile.name)==='first employer').settings.rate,'30');
  delete budget.payrollPreferences;
  assert.deepEqual(budget,original);
});

test('payroll preferences survive a full workspace backup alongside preserved budget amounts',async()=>{
  const recovery=runInNewContext(script('guest-recovery-core.txt')
    .replace('/* recovery-storage */',()=>script('guest-recovery-storage.txt'))+'\nguestRecovery',{
    crypto:globalThis.crypto,TextEncoder,TextDecoder,btoa,atob
  });
  const records=Object.fromEntries(recovery.keys.map(key=>[key,null]));
  records.budget=JSON.stringify({balance:620.21,
    bills:[{id:'bill',name:'Rent',amount:500,dueDate:'2026-12-15',frequency:'monthly'}],
    paychecks:[{id:'legacy',name:'Job',amount:995.55,date:'2026-12-04',status:'received'}],
    payrollPreferences:{tax:{filing:'single'},employers:[{name:'Job',settings:{state:'NC',frequency:'biweekly'}}],lastEmployer:'Job',defaultState:'VA'}
  });
  const decoded=await recovery.decode(await recovery.encode(records,'','1.0.0'));
  assert.equal(decoded.records.budget,records.budget);
});

test('the guest build includes ten paycheck definitions and retains the supported tax year boundary',()=>{
  const html=readFileSync(path.join(__dirname,'..','guest-demo.html'),'utf8');
  const definitions=runInNewContext(script('guest-financial-definitions.txt')+'\nguestFinancialDefinitions');
  assert.equal(Object.keys(definitions).length,10);
  assert.match(html,/className='text-sm';\s+const summary=document.createElement\('summary'\)/);
  assert.match(html,/section\('Paycheck terms','terms','Paycheck terms'/);
  assert.match(html,/Number\(date\.value\.slice\(0,4\)\)/);
  assert.match(html,/taxBreakdown:stateOmitted\?null:/);
  const valid=model.calculate({...data,year:Number('2026-12-31'.slice(0,4))});
  assert.equal(valid.net,81442);
  assert.equal(model.calculate({...data,year:Number('2027-01-01'.slice(0,4))}).net,81973);
});

test('2027 federal Worksheet 1A, NC-30 and Social Security wage cap',()=>{
 const input={...data,year:2027};
 const result=model.calculate(input);
 assert.equal(result.federal,7677);
 assert.equal(result.state,2700);
 assert.equal(result.socialSecurity,6200);
 assert.equal(result.medicare,1450);
 assert.equal(result.net,81973);
 assert.equal(model.calculate({...input,regular:450,state:{code:'NC',allowances:2}}).state,400);
 assert.equal(model.calculate({...input,ytd:{socialSecurity:192000}}).socialSecurity,1860);
 for(const [filing,annual,base] of [['joint',137250,11974],['single',68625,5987],['head',94575,7993]]){
   const check=model.calculate({...input,frequency:'monthly',regular:annual/12,federal:{filing},state:{code:'TX'}});
   assert.equal(check.federal,Math.round(base*100/12),filing);
 }
 for(const [filing,annual,base] of [['joint',29400,1280],['single',14700,640],['head',47288,3996.50]]){
   const check=model.calculate({...input,frequency:'monthly',regular:Math.round(annual/12*100)/100,federal:{filing,multiple:true},state:{code:'TX'}});
   assert.ok(Math.abs(check.federal-Math.round(base*100/12))<=1,filing);
 }
});


test('residence default is opt-in, validates states, and preserves explicit employer settings',()=>{
  const preferences=runInNewContext(script('guest-payroll-preferences.txt')+'\nguestPayrollPreferences');
  const budget={bills:[{id:'rent',amount:500}],paychecks:[{id:'existing',amount:123,state:'TX'}]};
  const original=structuredClone(budget);
  assert.equal(preferences.employmentState(budget,null),'');
  budget.payrollPreferences=preferences.saveDefaultState(budget,'NC');
  assert.equal(preferences.employmentState(budget,null),'NC');
  budget.payrollPreferences=preferences.save(budget,'employer',{state:'VA',rate:'25'},'Job');
  assert.equal(preferences.read(budget).defaultState,'NC');
  assert.equal(preferences.employmentState(budget,preferences.read(budget).employers[0]),'VA');
  budget.payrollPreferences=preferences.save(budget,'tax',{filing:'joint'});
  assert.equal(preferences.read(JSON.parse(JSON.stringify(budget))).defaultState,'NC');
  assert.equal(preferences.employmentState(budget,{settings:{state:'invalid'}}),'NC');
  assert.throws(()=>preferences.saveDefaultState(budget,'not-a-state'));
  budget.payrollPreferences=preferences.saveDefaultState(budget,'');
  assert.equal(preferences.employmentState(budget,null),'');
  assert.equal(preferences.employmentState(budget,preferences.read(budget).employers[0]),'VA');
  delete budget.payrollPreferences;
  assert.deepEqual(budget,original);
});
