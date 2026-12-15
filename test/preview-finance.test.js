'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const express=require('express');
const configure=require('../private-banking.cjs');
const preview=require('../private-beta-preview.cjs');

test('generated preview reads fictional posted transactions without changing bank data',async()=>{
 const password=randomUUID();
 const env={FLOWPAY_DEVELOPER_PREVIEW:'true',FLOWPAY_BANKING_ORIGIN:'https://preview.example',
  FLOWPAY_PREVIEW_PASSWORD_SHA256:createHash('sha256').update(password).digest('hex')};
 const html=configure(env).document().html;
 const script=html.match(/<script[^>]*id="guest-financial-insights-script"[^>]*>([\s\S]+?)<\/script>/)[1];
 assert.match(script,/Personal Finances/);
 const app=express();
 app.use(preview(env,env.FLOWPAY_BANKING_ORIGIN));
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 try{
  const endpoint='http://127.0.0.1:'+server.address().port+'/preview-api/bank-transactions';
  const read=async()=> (await (await fetch(endpoint,{headers:{Authorization:'Basic '+Buffer.from('developer:'+password).toString('base64')}})).json()).transactions;
  const bank=await read(),rent=bank.find(t=>t.id==='preview-rent');
  const source=bank.map(t=>({...t,match:t===rent?{kind:'bill',target:'sample|'+t.transaction_date}:{kind:'separate'}}));
  const window={financeBank:()=>source};
  const calculate=Function('window','document',script.replace('const finance=financeModel();','window.calculate=financeData;const finance=financeModel();')+';return window.calculate;')(window,{addEventListener(){}});
  const state={bankAccountId:rent.account_id,bills:[{id:'sample'}],finance:{rules:[{incoming:false,bill:'sample',type:'expense',start:'',parts:[{name:'River',unit:'%',value:5000}]}]}};
  const report=calculate(state,new Date().toISOString().slice(0,10));
  assert.equal(report.cash.length,bank.filter(t=>!t.pending).length);
  const item=report.rows.find(t=>t.key==='b:'+rent.id);
  assert.equal(item.personal,48000);
  assert.equal(item.net,96000);
  assert.equal(item.outstanding,48000);
  assert.equal(report.personal.some(t=>t.kind==='income'),false);
  assert.deepEqual(await read(),bank);
 }finally{server.close();}
});
