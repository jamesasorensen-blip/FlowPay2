'use strict';
const express = require('express');
const {createHash, timingSafeEqual} = require('node:crypto');

function createPreview(env, frontend) {
  const hash = env.FLOWPAY_PREVIEW_PASSWORD_SHA256;
  if (!/^[a-f0-9]{64}$/.test(hash || '')) throw Error('Developer Preview credentials are required');
  const expected = Buffer.from(hash, 'hex');
  const router = express.Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    const auth = req.get('Authorization') || '';
    const credentials = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString('utf8') : '';
    const password = credentials.startsWith('developer:') ? credentials.slice(10) : '';
    if (!password || !timingSafeEqual(createHash('sha256').update(password).digest(), expected)) {
      return res.set('WWW-Authenticate', 'Basic realm="FlowPay Developer Preview", charset="UTF-8"').sendStatus(401);
    }
    next();
  });
  router.use('/preview-api', (req,res,next) => {
    if (req.method !== 'GET' && (req.get('Origin') !== frontend || !req.is('application/json'))) return res.sendStatus(403);
    next();
  }, express.json({limit:'500kb'}));

  const item = {id:'preview-first-citizens', institution_id:'preview:first-citizens',
    institution_name:'First Citizens', verified_institution:true};
  const bankAccounts = now => [
    {id:'preview-checking',name:'Everyday checking',mask:'4242',type:'depository',subtype:'checking',current_balance:2686.39,available_balance:2546.39},
    {id:'preview-savings',name:'Emergency savings',mask:'7373',type:'depository',subtype:'savings',current_balance:6490,available_balance:6490}
  ].map(account=>({...account,connection_id:item.id,currency:'USD',balance_source:'plaid_live',
    balance_updated_at:now,balance_retrieved_at:now}));
  const date = days => new Date(Date.now()-days*86400000).toISOString().slice(0,10);
  const ledger = () => [
    ['market','Oak Street Market',82.16,0,false],['coffee','Juniper Coffee',12.85,0,true],
    ['gas','Riverside Fuel',43.11,1,false],['wages','Hawthorne Design Payroll',-1450,2,false],
    ['internet','Maple Fiber',65,4,false],['rent','Pine Terrace Apartments',960,12,false],
    ['books','Cedar Bookshop',28.40,24,false],['electric','City Utilities',91.60,35,false]
  ].map(([id,description,amount,ago,pending])=>({id:'preview-'+id,description,merchant_name:description,amount,pending,
    account_id:'preview-checking',transaction_date:date(ago),currency:'USD'}));
  let revision = 0, records = {}, scenario = 'normal', updated = new Date().toISOString(), transactions = ledger();
  const api = '/preview-api';
  const financeEnabled = env.FLOWPAY_PREVIEW_FINANCE_RECORDS === 'true';
  const coreEnabled=financeEnabled&&env.FLOWPAY_PREVIEW_CORE_RECORDS==='true';
  const attachmentsEnabled=coreEnabled&&env.FLOWPAY_PREVIEW_ATTACHMENTS==='true';
  const fictional = {workspace:'developer-preview',owner:'fictional-owner'};
  const createFinance = async () => {
    const {localD1,memoryBucket}=await import('./cloudflare/local-record-storage/fixtures.mjs');
    const {stageMigration}=await import('./cloudflare/local-record-storage/migration.mjs');
    const store=localD1();
    await stageMigration(store.db,fictional,{source:JSON.stringify({records:{}}),revision:0});
    if(coreEnabled)store.sql.prepare('INSERT INTO fp_residual_workspace(workspace,owner,data_json,revision) VALUES (?,?,?,0)')
      .run(fictional.workspace,fictional.owner,JSON.stringify({records:{}}));
    if(attachmentsEnabled){
      const {attachmentStorage}=await import('./cloudflare/local-record-storage/attachments.mjs');
      store.images=attachmentStorage(memoryBucket());
    }
    return store;
  };
  let financeStore=financeEnabled?createFinance():null;
  if(financeEnabled){
    const serve=handler=>async(req,res)=>{
      try{
        const finance=await import('./cloudflare/local-record-storage/finance.mjs');
        res.json(await handler(finance,(await financeStore).db,req));
      }catch(error){res.status(error.status||503).json({error:error.status?error.message:'Unable to access fictional financial records'});}
    };
    router.get(api+'/finance-records',serve((finance,db,req)=>finance.readFinancePage(db,fictional,req.query.kind,req.query.after??'')));
    router.get(api+'/finance-history',serve((finance,db,req)=>finance.readHistory(db,fictional,Number(req.query.before??Number.MAX_SAFE_INTEGER))));
    router.post(api+'/finance-records',serve((finance,db,req)=>finance.applyCorrection(db,fictional,req.body)));
  }

  if(attachmentsEnabled){
    router.get(api+'/workspace-attachment',async(req,res)=>{
      try{
        const image=await (await financeStore).images.read(fictional,req.query.id);
        if(!image)return res.status(404).json({error:'Attachment not found'});
        res.json({type:image.httpMetadata.contentType,base64:Buffer.from(image.bytes).toString('base64')});
      }catch{res.status(400).json({error:'Invalid attachment reference'});}
    });
    router.post(api+'/workspace-attachment',async(req,res)=>{
      try{
        const {purpose,type,base64}=req.body??{};
        if(typeof base64!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))throw Error('Invalid attachment data');
        res.json(await (await financeStore).images.upload(fictional,{id:req.query.id,purpose,type,bytes:Buffer.from(base64,'base64')}));
      }catch{res.status(400).json({error:'Unable to upload fictional attachment'});}
    });
  }
  router.get(api+'/banking-session', (_req,res)=>res.json({approved:true}));
  router.get(api+'/me', (_req,res)=>res.json({workspace:'full-guest-staging-private-banking'}));
  router.get(api+'/user-data', async (_req,res)=>{
    if(!coreEnabled)return res.json({revision,data:{records},...(financeEnabled?{financeRecords:true}:{})});
    try{
      const {readCoreWorkspace}=await import('./cloudflare/local-record-storage/core-workspace.mjs');
      const saved=await readCoreWorkspace((await financeStore).db,fictional);
      res.json({revision:saved.revision,data:saved.revision?saved.data:{records:{}},financeRecords:true,coreRecords:true,privateAttachments:attachmentsEnabled});
    }catch{res.status(503).json({error:'Unable to read fictional workspace records'});}
  });
  router.put(api+'/user-data', async (req,res)=>{
    if(coreEnabled){
      if(req.body?.financeProtocol!==2)return res.status(409).json({error:'Refresh to save these records'});
      try{
        if(req.body.statementImport){
          const {writeStatementImport}=await import('./cloudflare/local-record-storage/statement-import.mjs');
          return res.json(await writeStatementImport((await financeStore).db,fictional,req.body.statementImport));
        }
        const {writeCoreWorkspace}=await import('./cloudflare/local-record-storage/core-workspace.mjs');
        return res.json(await writeCoreWorkspace((await financeStore).db,fictional,req.body));
      }catch(error){
        return res.status(error.status??503).json({error:error.status?error.message:'Unable to save fictional workspace records'});
      }
    }
    const data = req.body?.data?.records;
    if(req.body?.revision!==revision) return res.status(409).json({error:'Preview was changed in another tab'});
    if(!data || typeof data!=='object' || Array.isArray(data) ||
       Object.entries(data).some(([key,value])=>!key.startsWith('flowpay_guest_v2:')||typeof value!=='string')) {
      return res.status(400).json({error:'Invalid preview workspace'});
    }
    if(financeEnabled&&req.body.financeProtocol!==1)return res.status(409).json({error:'Fictional finance uses record storage'});
    records=data;res.json({revision:++revision});
  });
  router.get(api+'/bank-accounts', (_req,res)=>{
    const time=scenario==='stale'?new Date(Date.now()-3*86400000).toISOString():updated;
    const accounts=bankAccounts(time);
    if(scenario==='missing')accounts[0].available_balance=null;
    res.json({accounts:scenario==='disconnected'?[]:accounts});
  });
  router.get(api+'/banking-usage', (_req,res)=>res.json({items:scenario==='disconnected'?[]:[{...item,last_synced_at:updated}],
    limits:{item:0,global:0,cooldown_seconds:0},banking_enabled:true,live_enabled:true,live_configured:false,
    live_requests:0,estimated_balance_cents:0,estimated_active_transactions_cents:0}));
  router.get(api+'/bank-transactions', (_req,res)=>res.json({transactions:scenario==='disconnected'?[]:transactions}));
  router.get(api+'/consent', (_req,res)=>res.json({consents:[{consent_type:'bank_connection',withdrawn_at:null}]}));
  router.post(api+'/scenario',(req,res)=>{
    const value=req.body?.scenario;
    if(!['normal','error','loading','stale','missing','disconnected','reset'].includes(value))return res.status(400).json({error:'Unknown preview scenario'});
    scenario=value==='reset'?'normal':value;
    if(value==='reset'){if(financeStore){const previous=financeStore;financeStore=createFinance();void previous.then(store=>store.sql.close());}records={};revision++;updated=new Date().toISOString();transactions=ledger();}
    res.json({success:true});
  });
  for(const endpoint of ['/live-balance','/sync-transactions','/reconnect-complete']){
    router.post(api+endpoint,async (req,res)=>{
      if(req.body?.connection_id!==item.id && !(endpoint==='/reconnect-complete'&&!req.body?.connection_id)){
        return res.status(404).json({error:'Preview connection unavailable'});
      }
      if(scenario==='loading')await new Promise(resolve=>setTimeout(resolve,1600));
      if(scenario==='error')return res.status(503).json({error:'Simulated institution timeout. Your last balance is still available.'});
      if(endpoint==='/reconnect-complete')scenario='normal';
      if(scenario==='disconnected')return res.status(409).json({error:'Connect the simulated bank first'});
      updated=new Date().toISOString();
      if(endpoint==='/sync-transactions')transactions=transactions.map(row=>({...row,pending:false}));
      res.json({success:true});
    });
  }
  router.delete(api+'/bank-connections/'+item.id,(_req,res)=>{scenario='disconnected';res.json({success:true});});
  router.use(api, (_req,res)=>res.status(404).json({error:'Preview endpoint unavailable'}));
  return router;
}
module.exports = createPreview;
