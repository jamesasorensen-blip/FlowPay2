import {fixture} from './synthetic-lifecycle.mjs';
import {localD1} from '../local-record-storage/fixtures.mjs';
import {stageMigration,freezeLegacy} from '../local-record-storage/migration.mjs';
import {readCoreWorkspace} from '../local-record-storage/core-workspace.mjs';
import {guards} from './maintenance-guards.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {capture,restore,reconstruct} from './successor-copy.mjs';
import assert from 'node:assert/strict';
const sha=s=>createHash('sha256').update(s).digest('hex');
export const file=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
export async function seed(){
  const {sql,db}=localD1(':memory:');
  const f=fixture(1,58,507532), owner=f.owner,revision=163;
  const id={workspace:'private-banking',owner};
  try{
    for(const path of ['production-banking-schema.sql','migrations/0001_webhook_receipts.sql',
     'migrations/0002_webhook_sync_jobs.sql','migrations/0003_sync_reconnect_state.sql',
     'migrations/0004_private_banking_access.sql','migrations/0005_private_record_storage.sql'])sql.exec(file(path));
    sql.prepare('INSERT INTO users VALUES(?)').run(owner);
    sql.prepare('INSERT INTO user_data(user_id,data_json,revision) VALUES(?,?,?)').run(owner,f.source,revision);
    sql.exec(`INSERT INTO bank_connections(id,user_id,item_id,encrypted_access_token,token_iv,sync_cursor) VALUES('c','${owner}','item','x','x','before');
      INSERT INTO bank_accounts(id,connection_id,name,available_balance) VALUES('acct','c','fixture',987.65);
      INSERT INTO bank_transactions(id,account_id,amount,transaction_date,pending) VALUES('tx','acct',54,'2026-03-08',0);
      INSERT INTO user_consents(id,user_id,consent_type,policy_version) VALUES('a','${owner}','bank_connection','fixture');
      INSERT INTO security_audit_log(id,user_id,action,resource_type) VALUES('log','${owner}','test','fixture');
      INSERT INTO private_banking_sessions VALUES('${owner}','expired',1,1);
      INSERT INTO plaid_sync_jobs(connection_id,generation) VALUES('c',1);`);
    await stageMigration(db,id,{source:f.source,revision},{requireFence:true});
    await freezeLegacy(db,id,revision);
    const core=await readCoreWorkspace(db,id);
    for(const g of guards)sql.exec(g.install);
    const snapshot=await capture(s=>sql.prepare(s).all());
    return {snapshot,expected:{owner,revision,sourceHash:sha(f.source),coreHash:sha(JSON.stringify(core.data)),
      schemaHash:snapshot.schemaHash,aggregate:snapshot.aggregate,uuid:'fixture'}};
  }finally{sql.close()}
}
if(import.meta.main){
  const {snapshot,expected}=await seed();
  const {sql}=localD1(':memory:');
  const target={uuid:'test',read:s=>sql.prepare(s).all(),append:s=>sql.exec(s),flush:()=>{}};
  expected.destination=target.uuid;
  await restore(snapshot,expected,target);
  await assert.rejects(restore(snapshot,expected,target),/empty/);
  await assert.rejects(restore(snapshot,{...expected,uuid:'test'},target),/identity/);
  const forward=structuredClone(snapshot);
  const id={workspace:'private-banking',owner:expected.owner};
  forward.rows.fp_finance_event.push({...id,sequence:59,id:'additional',
    payload:JSON.stringify({id:'additional',op:'change',effects:[]})});
  const {recovered}=await reconstruct(forward,id);
  assert.equal(JSON.parse(recovered.records['flowpay_guest_v2:budget']).finance.history.at(-1).id,'additional');
  forward.rows.fp_finance_event.at(-1).sequence=60;
  await assert.rejects(reconstruct(forward,id),/missing forward event/);
  snapshot.rows.bank_accounts[0].available_balance=321.45;
  await assert.rejects(restore(snapshot,expected,target),/unapproved/);
  sql.close();
  console.log('Full-schema restore and negative checks passed');
}
