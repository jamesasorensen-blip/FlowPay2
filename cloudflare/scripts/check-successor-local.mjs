import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {guards,inspection,verifyDrain} from './maintenance-guards.mjs';
import {retain,maintenanceTick} from '../banking-maintenance.mjs';
import successor from '../successor-banking-worker.mjs';

const {Miniflare,convertV4MiniflareOptions=opts=>opts}=createRequire(import.meta.url)('miniflare');
const mf=new Miniflare(convertV4MiniflareOptions({compatibilityDate:'2026-11-08',modules:true,
  script:'export default {}',d1Databases:['original','successor','inbox'],outboundService:()=>Response.error()}));
const dir=mkdtempSync(join(tmpdir(),'flowpay-old-'));
const ref='9a4aefe3a6752d54fdef18331dd2f145e41485ae';
try {
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8'});
  for(const file of git('ls-tree','-r','--name-only',ref,'cloudflare').split('\n')){
    if(!/^cloudflare\/(staging-worker|bank-balance-snapshots|local-record-storage\/[\w-]+)\.mjs$/.test(file))continue;
    mkdirSync(dirname(join(dir,file)),{recursive:true});
    writeFileSync(join(dir,file),git('show',ref+':'+file));
  }
  mkdirSync(join(dir,'scripts'));
  writeFileSync(join(dir,'scripts/private-banking-model.js'),git('show',ref+':scripts/private-banking-model.js'));
  const old=await import(pathToFileURL(join(dir,'cloudflare/staging-worker.mjs')));
  const [src,dst,box]=await Promise.all(['original','successor','inbox'].map(k=>mf.getD1Database(k)));
  const apply=(db,path)=>db.exec(readFileSync(new URL('../'+path,import.meta.url),'utf8')
    .replace(/--[^\n]*/g,'').replace(/\s+/g,' '));
  await apply(box,'maintenance-inbox.sql');
  const prior={DB:src,STAGING_TEST_USER_ID:'owner',PLAID_ENV:'sandbox'};
  const env={...prior,DB:dst,MAINTENANCE_WEBHOOK_DB:box,PRIVATE_BANKING_MAINTENANCE:'true'};
  const event={item_id:'item',webhook_type:'TRANSACTIONS',webhook_code:'SYNC_UPDATES_AVAILABLE'};
  const pending=Promise.withResolvers();
  let delayed;
  for(const db of [src,dst]){
    for(const file of ['production-banking-schema.sql','migrations/0001_webhook_receipts.sql',
      'migrations/0002_webhook_sync_jobs.sql','migrations/0003_sync_reconnect_state.sql',
      'migrations/0004_private_banking_access.sql','migrations/0005_private_record_storage.sql'])
      await apply(db,file);
    await db.exec("INSERT INTO users(id) VALUES ('owner'); INSERT INTO bank_connections(id,user_id,item_id,encrypted_access_token,token_iv,institution_name) VALUES ('c','owner','item','x','x','bank'); INSERT INTO user_consents(id,user_id,consent_type,policy_version) VALUES ('a','owner','bank_connection','fixture'); INSERT INTO plaid_sync_jobs(connection_id,generation) VALUES ('c',1);");
    if(db===src){
      const prepared=src.prepare('UPDATE bank_connections SET sync_cursor=? WHERE id=?').bind('late','c');
      delayed=pending.promise.then(()=>prepared.run());
    }
    await db.batch(guards.map(g=>db.prepare(g.install)));
    verifyDrain((await db.prepare(inspection).all()).results);
  }
  const runtime={BANKING_DB_V2:dst,ENABLE_FINANCE_RECORD_STORAGE:'true',PRIVATE_BANKING_MAINTENANCE:'true',
    MAINTENANCE_WEBHOOK_DB:box,BANKING_FRONTEND_ORIGIN:'https://fixture.invalid'};
  const request=(headers={},method='GET')=>new Request('https://api.invalid/user-data',
    {headers:{Origin:runtime.BANKING_FRONTEND_ORIGIN,...headers},method});
  assert.throws(()=>successor.fetch(request(),{...runtime,BANKING_DB:src},{}),/bindings/);
  assert.equal((await successor.fetch(request(),runtime,{})).status,503);
  const receipt=()=>retain(env,{id:'c'},event,'a'.repeat(64));
  await Promise.all([receipt(),receipt()]);
  assert.equal((await successor.fetch(request(),runtime,{})).status,503);
  // The original handler has finished ownership checks. Delay only its final batch.
  const ready=Promise.withResolvers();
  const lateReceipt=old.recordWebhookReceipt({...prior,DB:{
    prepare:sql=>src.prepare(sql),
    async batch(items){ready.resolve();await pending.promise;return src.batch(items);}
  }},event,'late');
  await Promise.race([ready.promise,lateReceipt.then(()=>{throw Error('Missing receipt batch');})]);
  const blockedReceipt=assert.rejects(lateReceipt,/maintenance/);
  const rejected=assert.rejects(delayed,/maintenance/);
  await dst.batch(guards.map(g=>dst.prepare(g.release)));
  assert.equal((await successor.fetch(request(),runtime,{})).status,503);
  pending.resolve();
  await Promise.all([rejected,
    blockedReceipt,
    assert.rejects(old.processSyncJobs(prior),/maintenance/),
    dst.prepare("UPDATE bank_connections SET sync_cursor='new' WHERE id='c'").run()]);
  verifyDrain((await src.prepare(inspection).all()).results);
  const state=db=>db.prepare('SELECT sync_cursor,generation FROM bank_connections JOIN plaid_sync_jobs ON id=connection_id').first();
  assert.deepEqual(await state(src),{sync_cursor:null,generation:1});
  await box.prepare("UPDATE maintenance_control SET mode='replay'").run();
  await assert.rejects(maintenanceTick({...env,DB:src}),/maintenance/);
  assert.equal((await box.prepare('SELECT applied FROM deliveries').first()).applied,null);
  // Commit the receipt, then lose the response before acknowledging the inbox.
  const {applyVerifiedReceipt}=await import('../staging-worker.mjs');
  await applyVerifiedReceipt(env,{id:'c'},event,'a'.repeat(64),true);
  await maintenanceTick(env);
  await receipt();
  assert.deepEqual(await state(dst),{sync_cursor:'new',generation:2});
  assert.equal((await dst.prepare('SELECT count(*) n FROM plaid_webhook_receipts').first()).n,1);
  runtime.PRIVATE_BANKING_MAINTENANCE='false';
  assert.equal((await successor.fetch(request(),runtime,{})).status,409);
  assert.match((await successor.fetch(request({},'OPTIONS'),runtime,{})).headers.get('Access-Control-Allow-Headers'),/X-FlowPay-Client/);
  const response=await successor.fetch(request({'X-FlowPay-Client':'records-2'}),runtime,{});
  assert.ok([401,403,503].includes(response.status));
  console.log('Local successor isolation, replay, interruption and client checks passed');
} finally {
  await mf.dispose();
  rmSync(dir,{recursive:true,force:true});
}
