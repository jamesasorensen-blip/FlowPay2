'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const model=fs.readFileSync(path.join(__dirname,'../scripts/guest-shopping-model.txt'),'utf8');
const {unitCost,packageChange,basketTotal,basketPrices,basketInflation,safeURL,fuelTotals,matchingAlternative,priceProvider,optimizeCheckout,shoppingPriceStale}=
  vm.runInNewContext('(()=>{'+model+';return {unitCost,packageChange,basketTotal,basketPrices,basketInflation,safeURL,fuelTotals,matchingAlternative,priceProvider,optimizeCheckout,shoppingPriceStale};})()', {URL});

test('unit pricing converts compatible sizes and distinguishes mass from volume',()=>{
  assert.equal(unitCost(350,500,'g').price,700);
  assert.equal(unitCost(350,0.5,'kg').price,700);
  assert.equal(unitCost(275,16,'fl oz').price,581);
  assert.equal(unitCost(350,1,'oz').dimension,'mass');
  assert.equal(unitCost(350,1,'fl oz').dimension,'volume');
  assert.equal(unitCost(350,0,'kg'),null);
  assert.equal(unitCost(350,0.0001,'kg'),null);
  assert.equal(packageChange({size:1,unit:'kg'},{size:900,unit:'g'}),true);
  assert.equal(packageChange({size:1,unit:'kg'},{size:900,unit:'mL'}),false);
});

test('baskets keep missing prices unknown and account for fees per retailer',()=>{
  const item=[{product:'a',quantity:2},{product:'b',quantity:1}];
  const quote=(product,retailer,price)=>({product,retailer,price,date:'2026-05-01'});
  const options={coupon:50,tax:500,shipping:200,fees:0};
  const found=basketPrices(item,[quote('a','North',500),quote('b','North',800),quote('b','South',400)],options);
  assert.equal(found.covered.find(o=>o.retailer==='South').total,null);
  assert.equal(found.covered.find(o=>o.retailer==='North').total,2038);
  assert.equal(found.split,1818);
  assert.equal(found.savings,220);
  assert.equal(basketPrices(item,[quote('a','North',500)],options).split,null);
  assert.equal(basketTotal(325,{coupon:500,tax:900,fees:25}),25);
});

test('personal inflation requires the same variant, size, retailer, location and actual prices',()=>{
  const item=[{product:'a',quantity:2}];
  const base={product:'a',date:'2026-04-01',retailer:'Store',location:'City',kind:'Actual purchase',size:1,unit:'kg',price:500};
  const next={...base,date:'2026-05-01',price:550};
  const result=basketInflation(item,[base,next],'2026-04-01','2026-05-01');
  assert.equal(result.previous,1000);
  assert.equal(result.current,1100);
  assert.equal(result.percent,0.1);
  assert.equal(basketInflation(item,[base,{...next,size:0.9}],'2026-04-01','2026-05-01'),null);
  assert.equal(basketInflation(item,[base,{...next,location:'Elsewhere'}],'2026-04-01','2026-05-01'),null);
});

test('fuel calculations include round-trip cost and withhold net when economy is unknown',()=>{
  const values=fuelTotals(350,10,25,12,380);
  assert.equal(values.total,3500);
  assert.equal(values.travel,182);
  assert.equal(values.net,3682);
  assert.equal(fuelTotals(350,10,null,12,380).net,null);
});

test('recorded data providers and safe links do not infer retailer metadata',()=>{
  assert.equal(safeURL('javascript:alert(0)'),null);
  assert.equal(safeURL('https://user:pass@example.test'),null);
  assert.equal(safeURL('https://example.test/product/1'),'https://example.test/product/1');
  assert.equal(priceProvider([{kind:'Estimated',price:275},{kind:'Live',price:50},{kind:'Advertised',price:0.1}]).list().length,1);
  assert.ok(matchingAlternative({id:'1',category:'Groceries',size:2,unit:'kg'},{id:'2',category:'Groceries',size:2,unit:'lb'}));
  assert.equal(matchingAlternative({id:'1',category:'Groceries',size:2,unit:'oz'},{id:'2',category:'Groceries',size:2,unit:'fl oz'}),false);
});

test('compiled shopping runtime parses as JavaScript',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../guest-demo.html'),'utf8');
  const runtime=html.split('<script id="guest-smart-shopping-script">')[1]?.split('</script>')[0];
  assert.ok(runtime);
  assert.doesNotThrow(()=>new vm.Script(runtime));
});

test('retailer-specific checkout costs can favor a different basket than cheapest individual items',()=>{
 const items=[{product:'a',quantity:1},{product:'b',quantity:1}];
 const quotes=[{product:'a',retailer:'A',price:500,date:'2026-01-01'},
  {product:'b',retailer:'A',price:600,date:'2026-01-01'},{product:'b',retailer:'B',price:500,date:'2026-01-01'}];
 const result=optimizeCheckout(items,quotes,{coupon:100,tax:500,shipping:400,fees:0,terms:[
  {retailer:'A',shipping:0,coupon:100,tax:0},{retailer:'B',fees:100}
 ]});
 assert.equal(result.individual.total,1322); // A 356 cents and B 966 cents after the shared coupon, tax and fees.
 assert.equal(result.best.total,900);
 assert.equal(result.best.lineCosts.reduce((sum,cost)=>sum+cost,0),900);
 assert.equal(result.best.selected.every(q=>q.retailer==='A'),true);
});

test('price freshness is explicit at the day boundary and missing totals remain unknown',()=>{
 assert.equal(shoppingPriceStale({date:'2026-11-01'},'2026-12-01',30),false);
 assert.equal(shoppingPriceStale({date:'2026-11-01'},'2026-12-02',30),true);
 assert.equal(optimizeCheckout([{product:'missing',quantity:1}],[],{}).best,null);
});
