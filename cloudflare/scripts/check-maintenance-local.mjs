// Optional local D1 integration. NODE_PATH may point at Wrangler's node_modules.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {guards,verifyDrain,inspection} from './maintenance-guards.mjs';
import {retain,maintenanceTick} from '../banking-maintenance.mjs';

const {Miniflare,convertV4MiniflareOptions=options=>options}=createRequire(import.meta.url)('miniflare');
const mf=new Miniflare(convertV4MiniflareOptions({compatibilityDate:'2026-11-08',modules:true,script:'export default {}',
  d1Databases:['BANKING_DB','MAINTENANCE_WEBHOOK_DB'],outboundService:()=>Response.error()}));
try {
  const db=await mf.getD1Database('BANKING_DB');
  const box=await mf.getD1Database('MAINTENANCE_WEBHOOK_DB');
  async function apply(database,file) {
    const sql=readFileSync(new URL('../'+file,import.meta.url),'utf8')
      .replace(/--[^\n]*/g,'').replace(/\s+/g,' ');
    await database.exec(sql);
  }
  for(const file of ['production-banking-schema.sql','migrations/0001_webhook_receipts.sql',
    'migrations/0002_webhook_sync_jobs.sql','migrations/0003_sync_reconnect_state.sql',
    'migrations/0004_private_banking_access.sql','migrations/0005_private_record_storage.sql'])
    await apply(db,file);
  await apply(box,'maintenance-inbox.sql');
  await db.exec("INSERT INTO users(id) VALUES ('owner'); INSERT INTO bank_connections(id,user_id,item_id,encrypted_access_token,token_iv,institution_name) VALUES ('c','owner','item','x','x','bank'); INSERT INTO user_consents(id,user_id,consent_type,policy_version) VALUES ('a','owner','bank_connection','fixture');");
  const env={DB:db,MAINTENANCE_WEBHOOK_DB:box,STAGING_TEST_USER_ID:'owner',REAL_BANKING:true,PRIVATE_BANKING_MAINTENANCE:'true'};
  await db.batch(guards.map(g=>db.prepare(g.install)));
  const schema=await db.prepare(inspection).all();
  verifyDrain(schema.results);
  assert.throws(()=>verifyDrain(schema.results.map(r=>({...r,live_leases:1}))));
  await assert.rejects(db.prepare("DELETE FROM users").run(),/maintenance/);
  const send=()=>retain(env,{id:'c'},{webhook_type:'TRANSACTIONS',webhook_code:'SYNC_UPDATES_AVAILABLE'},'a'.repeat(64));
  await Promise.all([send(),send()]);
  await maintenanceTick(env);
  assert.equal((await box.prepare('SELECT count(*) n FROM deliveries').first()).n,1);
  // Simulate delivery bursts, overlapping cron invocations and multiple ticks.
  for(let n=1;n<=20;n++){
    const deliver=()=>retain(env,{id:'c'},{webhook_type:'TRANSACTIONS',webhook_code:'SYNC_UPDATES_AVAILABLE'},
      n.toString(16).padStart(64,'0'));
    await Promise.all([deliver(),deliver()]);
  }
  await db.batch(guards.map(g=>db.prepare(g.release)));
  await box.prepare("UPDATE maintenance_control SET mode='replay'").run();
  await maintenanceTick(env);
  assert.equal((await box.prepare('SELECT count(*) n FROM deliveries WHERE applied IS NOT NULL').first()).n,6);
  await Promise.all([maintenanceTick(env),maintenanceTick(env)]);
  assert.equal((await box.prepare('SELECT mode FROM maintenance_control').first()).mode,'replay');
  for(let i=0;i<3;i++)await maintenanceTick(env);
  await send();
  assert.equal((await db.prepare('SELECT generation FROM plaid_sync_jobs').first()).generation,21);
  assert.equal((await db.prepare('SELECT count(*) n FROM plaid_webhook_receipts').first()).n,21);
  assert.equal((await box.prepare('SELECT count(*) n FROM deliveries WHERE applied IS NOT NULL').first()).n,21);
  assert.equal((await box.prepare('SELECT mode FROM maintenance_control').first()).mode,'direct');
  console.log('Local D1 guard, duplicate and replay checks passed');
} finally { await mf.dispose(); }