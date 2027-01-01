const {test}=require('node:test');
const assert=require('node:assert/strict');
const m=require('../scripts/private-shopping-calculator.js');
test('all states, editable state/local/grocery/extra rates and exact cents',()=>{
 assert.equal(Object.keys(m.states).length,51);
 assert.equal(m.defaultsFor('NC').food,2);
 const rates={state:'NC',general:4.75,local:2,food:2,extra:5};
 assert.equal(m.validRates(rates),true);
 const result=m.calculate([{name:'Household',price:100,qty:1,tax:'other'},{name:'Food',price:25,qty:2,tax:'food'},{name:'Extra',price:10,qty:1,tax:'extra'}],rates);
 assert.deepEqual(result,{subtotal:16000,stateLocal:843,additional:50,total:16893,incomplete:false,needsTax:false});
 assert.equal(m.calculate([{name:'Item',price:5,qty:1,tax:'other'}],{...rates,local:-10}).needsTax,true);
 assert.equal(m.calculate([{name:'Item',price:5,qty:1,tax:'other'}],{...rates,local:''}).needsTax,true);
 assert.equal(m.calculate([{name:'Item',price:-5,qty:1,tax:'other'}],rates).incomplete,true);
});
test('warnings use planned cash flow; upcoming paycheck can cover next bill',()=>{
 const params={total:2000,balance:5000,safe:3000,nextBill:{name:'Rent',date:'2027-01-02',amount:8000},savings:0};
 assert.equal(m.forecastWarnings({...params,projectedRows:[{date:'2027-01-02',balance:90,out:80}]}).severity,0);
 assert.equal(m.forecastWarnings({...params,projectedRows:[{date:'2027-01-02',balance:10,out:80}]}).severity,3);
 assert.equal(m.forecastWarnings({...params,total:6000,projectedRows:[]}).severity,4);
});
test('Smart Shopping price observations, preserve unrelated records and deduplicate',()=>{
 let i=0;const options={store:'Test market',date:'2027-01-01',now:2,id:()=>String(++i)};
 const book={...m.parseBook(null),shoppingCalculator:{state:'NC'},products:[{id:'old',name:'Milk',size:2,unit:'gal'}],lists:[{id:'existing'}]};
 const rows=[{name:'Milk',price:3.49,qty:3,tax:'food'}];
 const result=m.observations(book,rows,options);
 assert.equal(result.added,1); assert.equal(result.book.products.length,2);
 assert.equal(result.book.quotes[0].price,349);assert.equal(result.book.quotes[0].kind,'Advertised');
 assert.deepEqual(result.book.lists,book.lists);assert.equal(book.quotes.length,0);
 assert.equal(m.observations(result.book,rows,{...options,store:'test MARKET'}).added,0);
 assert.equal(m.observations(result.book,rows,{...options,store:'Other market'}).added,1);
});
test('price recognition offers ambiguous amounts, rejects UPC and percentages',()=>{
 assert.deepEqual(m.parsePriceText('MILK\n$3.49\n1234567890\n10.00%'),[3.49]);
 assert.deepEqual(m.parsePriceText('$3.49 regular $4.99'),[3.49,4.99]);
 assert.deepEqual(m.parsePriceText('1234567890 10.50%'),[]);
});
