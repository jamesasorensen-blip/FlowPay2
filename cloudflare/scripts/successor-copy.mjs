// In-memory only. No credential discovery, file dump or release operation.
import {createHash} from 'node:crypto';
import {tables,verifyDrain,inspection} from './maintenance-guards.mjs';
import {sql} from '../local-record-storage/wrangler-d1.mjs';
import {localD1} from '../local-record-storage/fixtures.mjs';
import model from '../../scripts/private-banking-model.js';
import {isDeepStrictEqual} from 'node:util';
import {verifyHistory,recoverSource,buildRecoverySnapshot,readMigratedEvent} from '../local-record-storage/migration.mjs';
import {readCoreWorkspace} from '../local-record-storage/core-workspace.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
const check=(v,msg)=>{if(!v)throw Error(msg)};
const catalog="SELECT type,name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY rowid";
const digest=rows=>sha(JSON.stringify(rows.map(x=>JSON.stringify(Object.entries(x).sort(([a],[b])=>a.localeCompare(b)))).sort()));
export async function capture(read){
  verifyDrain(await read(inspection));
  const schema=await read(catalog);
  check(!(await read('PRAGMA foreign_key_check')).length,'foreign keys');
  check(!(await read("SELECT name FROM sqlite_schema WHERE name='sqlite_sequence'")).length,'sequence requires review');
  const rows={},hashes={};
  for(const t of tables){
    rows[t]=await read('SELECT * FROM '+t);
    hashes[t]=digest(rows[t]);
    for(const row of rows[t])for(const v of Object.values(row))
      check(v===null||typeof v==='string'&&!v.includes('\0')||typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<2**53,'unsupported value');
  }
  verifyDrain(await read(inspection));
  return {schema,rows,hashes,aggregate:sha(JSON.stringify(hashes)),schemaHash:sha(JSON.stringify(schema))};
}
function statements({schema,rows}){
  const out=[];
  for(const x of schema)if(x.type!=='trigger')out.push(x.sql);
  for(const {name:t} of schema.filter(x=>x.type==='table')){
    check(tables.includes(t),'unexpected table');
    for(const row of rows[t]){
      const data={...row};
      if(t==='user_data')data.data_json='';
      const keys=Object.keys(data);
      check(keys.every(k=>/^\w+$/.test(k)),'bad column');
      out.push(sql('INSERT INTO '+t+' ('+keys.join()+') VALUES ('+keys.map(()=>'?').join()+')',Object.values(data)));
      if(t==='user_data')for(const part of row.data_json.match(/.{1,15000}/gsu)||[])
        out.push(sql('UPDATE user_data SET data_json=data_json||? WHERE user_id=?',[part,row.user_id]));
    }
  }
  for(const x of schema)if(x.type==='trigger')out.push(x.sql);
  check(out.every(s=>Buffer.byteLength(s)<99000),'statement size');
  return out;
}
export async function validate(snapshot,expected){
  const {rows:r,schema,hashes}=snapshot;
  check(sha(JSON.stringify(schema))===expected.schemaHash&&sha(JSON.stringify(hashes))===expected.aggregate&&
    tables.every(t=>digest(r[t])===hashes[t]),'unapproved snapshot');
  const {owner,revision,sourceHash}=expected;
  const id={workspace:'private-banking',owner};
  for(const t of tables)for(const row of r[t]){
    for(const key of ['owner','user_id','owner_id'])if(key in row)check(row[key]===owner,'owner mismatch');
    if('workspace' in row)check(row.workspace===id.workspace,'workspace mismatch');
  }
  const w=r.fp_record_workspace[0];
  check(r.users.length===1&&r.users[0].id===owner&&r.user_data.length===1&&
    r.fp_record_workspace.length===1&&w.active===1&&w.fence_required===1&&
    r.fp_legacy_fence.length===1&&r.fp_residual_workspace.length===1&&
    r.user_data[0].revision===revision&&sha(r.user_data[0].data_json)===sourceHash,'authority');
  const {core,recovered}=await reconstruct(snapshot,id);
  check(core.revision===revision&&sha(JSON.stringify(core.data))===expected.coreHash,'core');
  const original=JSON.parse(r.user_data[0].data_json).records;
  const key='flowpay_guest_v2:budget';
  const before=JSON.parse(original[key]),after=JSON.parse(recovered.records[key]);
  // verifyHistory already compared the raw events byte for byte. The recovery
  // exporter decorates reversed events with a derived flag.
  const undone=new Set(before.finance.history.filter(e=>e.op==='undo').map(e=>e.target));
  for(const e of before.finance.history)if(undone.has(e.id))e.undone=true;
  check(isDeepStrictEqual(before.finance.entries,after.finance.entries)&&
    isDeepStrictEqual(before.finance.rules??[],after.finance.rules)&&
    isDeepStrictEqual(before.finance.history,after.finance.history),'financial history');
  before.finance.rules??=[];
  original[key]=JSON.stringify(before);
  check(model.sameCoreWorkspace(original,recovered.records),'financial equivalence');
}

// For forward recovery, accept only a newly guarded snapshot of the chosen authority.
// Do not replay stale legacy data over this result.
export async function reconstruct(snapshot,id){
  const {db,sql:mem}=localD1(':memory:');
  const r=snapshot.rows;
  try{
    for(const s of statements(snapshot))mem.exec(s);
    verifyDrain(mem.prepare(inspection).all());
    check(!mem.prepare('PRAGMA foreign_key_check').get(),'foreign keys');
    const a=await recoverSource(db,id);
    check(a.source===r.user_data[0].data_json&&a.revision===r.user_data[0].revision,'archive');
    const b=JSON.parse(JSON.parse(a.source).records['flowpay_guest_v2:budget']);
    const events=[...b.finance.history];
    // A newer authority may have appended corrections after the archived prefix.
    while(events.length<r.fp_finance_event.length){
      const event=await readMigratedEvent(db,id,events.length+1);
      check(event,'missing forward event');
      events.push(event);
    }
    await verifyHistory(db,id,events);
    const core=await readCoreWorkspace(db,id);
    const recovered=await buildRecoverySnapshot(db,id,core.data);
    check(!mem.prepare('SELECT 1 FROM private_banking_sessions WHERE revoked_at IS NULL AND expires_at>unixepoch()').get(),'active session');
    return {core,recovered};
  }finally{mem.close()}
}
export async function restore(snapshot,expected,target){
  check(target.uuid&&target.uuid!==expected.uuid&&expected.uuid&&target.uuid===expected.destination,'identity');
  await validate(snapshot,expected);
  check(!(await target.read(catalog)).length,'destination must be empty');
  for(const stmt of statements(snapshot))await target.append(stmt);
  await target.flush();
  const copy=await capture(target.read);
  // Creation interleaves triggers on the original. Compare definitions and relative trigger order.
  const order=s=>s.filter(x=>x.type==='trigger').map(x=>x.name);
  check(digest(copy.schema)===digest(snapshot.schema)&&JSON.stringify(order(copy.schema))===JSON.stringify(order(snapshot.schema)),'schema mismatch');
  check(copy.aggregate===expected.aggregate,'data mismatch');
  await validate(copy,{...expected,schemaHash:copy.schemaHash});
  return copy;
}
