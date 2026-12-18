import model from '../../scripts/private-banking-model.js';
import {seedCoreWorkspace,splitSupportingRecords} from './core-workspace.mjs';
import {digest} from './finance.mjs';

const chunkLength = 16000;
const readChunk = (db,scope,stream) => db.prepare(
  'SELECT value FROM fp_legacy_chunk WHERE workspace=? AND owner=? AND stream=? ORDER BY part'
).bind(...scope,stream).all();

export async function recoverSource(db, identity) {
  const scope=[identity.workspace,identity.owner];
  const manifest=await db.prepare('SELECT source_revision,source_digest FROM fp_record_workspace WHERE workspace=? AND owner=?')
    .bind(...scope).first();
  if(!manifest)throw Error('Migration not found');
  const {results}=await readChunk(db,scope,'workspace');
  const source=results.map(row=>row.value).join('');
  if(await digest(source)!==manifest.source_digest)throw Error('Backup verification failed');
  return {source,revision:manifest.source_revision};
}

// Trusted local migration entry point. Freeze legacy writes before taking
// the source snapshot. This helper never changes user_data.
export async function stageMigration(db, identity, {source,revision}, {stopAfter=Infinity,requireFence=false}={}) {
  const scope=[identity.workspace,identity.owner];
  if(scope.some(value=>typeof value!=='string'||!value)||!Number.isSafeInteger(revision)||revision<0)throw Error('Invalid migration scope');
  const hash=await digest(source);
  const workspace=JSON.parse(source);
  const budget=JSON.parse(workspace.records['flowpay_guest_v2:budget']??'{}');
  const finance=budget.finance??{};
  const rows=[...(finance.entries??[]).map(([id,value])=>['override',id,value]),
    ...(finance.rules??[]).map(value=>['rule',value.id,value])];
  const ids=new Set();
  for(const [kind,id,value] of rows){
    const k=kind+':'+id;
    if(typeof id!=='string'||!/^[a-zA-Z0-9:_-]{1,160}$/.test(id)||ids.has(k)||
      !value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid or duplicate legacy record');
    ids.add(k);
  }
  const events=(finance.history??[]).map((event,i)=>({id:event.id??'legacy-'+i,event}));
  if(new Set(events.map(row=>row.id)).size!==events.length)throw Error('Duplicate legacy event');
  await db.prepare('INSERT INTO fp_record_workspace(workspace,owner,source_revision,source_digest,fence_required) VALUES (?,?,?,?,?) ON CONFLICT(workspace,owner) DO NOTHING')
    .bind(...scope,revision,hash,Number(requireFence)).run();
  const existing=await db.prepare('SELECT * FROM fp_record_workspace WHERE workspace=? AND owner=?').bind(...scope).first();
  if(existing.source_digest!==hash||existing.source_revision!==revision||existing.fence_required!==Number(requireFence))throw Error('Migration source changed');
  if(existing.active)return {active:true,records:rows.length,events:events.length};

  let pending=[], batches=0;
  async function add(sql,params) {
    pending.push(db.prepare(sql).bind(...params));
    if(pending.length===40){
      await db.batch(pending);
      pending=[];
      batches++;
    }
  }
  async function chunks(stream,text) {
    for(let offset=0,part=0;offset<text.length;part++){
      let end=Math.min(text.length,offset+chunkLength);
      if(end<text.length&&text.charCodeAt(end-1)>=0xd800&&text.charCodeAt(end-1)<=0xdbff)end--;
      await add('INSERT INTO fp_legacy_chunk VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING',[...scope,stream,part,text.slice(offset,end)]);
      if(batches>=stopAfter)return;
      offset=end;
    }
  }
  await chunks('workspace',source);
  if(batches>=stopAfter)return {active:false};
  for(const [kind,id,value] of rows){
    await add('INSERT INTO fp_finance_record VALUES (?,?,?,?,1,?) ON CONFLICT DO NOTHING',[...scope,kind,id,JSON.stringify(value)]);
    if(batches>=stopAfter)return {active:false};
  }
  for(const [i,{id,event}] of events.entries()){
    const serialized=JSON.stringify(event);
    let payload=serialized;
    if(serialized.length>chunkLength){
      const stream='event:'+i;
      await chunks(stream,serialized);
      if(batches>=stopAfter)return {active:false};
      payload=JSON.stringify({archived:true,stream,id,time:event.time});
    }
    await add('INSERT INTO fp_finance_event VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING',[...scope,i+1,id,payload]);
    if(batches>=stopAfter)return {active:false};
  }
  if(pending.length)await db.batch(pending);
  const recovered=await recoverSource(db,identity);
  if(recovered.source!==source)throw Error('Backup bytes changed');
  const {results:stored}=await db.prepare('SELECT kind,id,revision,value FROM fp_finance_record WHERE workspace=? AND owner=?')
    .bind(...scope).all();
  const byId=new Map(stored.map(row=>[row.kind+':'+row.id,row.value]));
  if(stored.some(row=>row.revision!==1)||stored.length!==rows.length || rows.some(([kind,id,value])=>byId.get(kind+':'+id)!==JSON.stringify(value))) {
    throw Error('Record migration verification failed');
  }
  await verifyHistory(db,identity,events.map(row=>row.event));
  // Local fixture activation only. Production needs a transactional legacy
  // write fence and a placement check against the frozen source revision.
  await db.prepare('UPDATE fp_record_workspace SET active=1 WHERE workspace=? AND owner=? AND source_digest=? AND source_revision=?')
    .bind(...scope,hash,revision).run();
  return {active:true,records:rows.length,events:events.length};
}

// Sequence is the authoritative order, including ties and backdated corrections.
// Compare stored payloads, before readHistory decorates them with derived undo state.
export async function verifyHistory(db,identity,history){
  const scope=[identity.workspace,identity.owner];
  const count=await db.prepare('SELECT count(*) AS total FROM fp_finance_event WHERE workspace=? AND owner=?').bind(...scope).first();
  if(count.total!==history.length)throw Error('History migration count changed');
  const seen=new Set();
  let cursor=0;
  for(;;){
    const {results}=await db.prepare(`
      SELECT sequence,id,payload FROM fp_finance_event
      WHERE workspace=? AND owner=? AND sequence>? ORDER BY sequence LIMIT 50
    `).bind(...scope,cursor).all();
    for(const row of results){
      const event=history[cursor];
      if(!event||row.sequence!==cursor+1||row.id!==(event.id??'legacy-'+cursor)||seen.has(row.id))
        throw Error('History identity or sequence changed');
      const stored=JSON.parse(row.payload);
      let payload=row.payload;
      if(stored.archived){
        if(stored.stream!=='event:'+cursor||stored.id!==row.id||stored.time!==event.time)throw Error('History archive mismatch');
        const page=await readChunk(db,scope,stored.stream);
        payload=page.results.map(chunk=>chunk.value).join('');
      }
      if(payload!==JSON.stringify(event))throw Error('History migration verification failed');
      seen.add(row.id);
      cursor++;
    }
    if(results.length<50)break;
  }
  if(cursor!==history.length)throw Error('History pagination ended early');
  return cursor;
}

export async function readMigratedEvent(db, identity, sequence) {
  const scope=[identity.workspace,identity.owner];
  if(!Number.isSafeInteger(sequence)||sequence<1)throw Error('Invalid history position');
  const row=await db.prepare(`
    SELECT payload FROM fp_finance_event WHERE workspace=? AND owner=? AND sequence=?
    AND EXISTS (SELECT 1 FROM fp_record_workspace WHERE workspace=? AND owner=? AND active=1)
  `).bind(...scope,sequence,...scope).first();
  if(!row)return null;
  const event=JSON.parse(row.payload);
  if(!event.archived)return event;
  const {results}=await readChunk(db,scope,event.stream);
  return JSON.parse(results.map(chunk=>chunk.value).join(''));
}

export async function freezeLegacy(db, identity, sourceRevision) {
  const {source,revision}=await recoverSource(db,identity);
  if(revision!==sourceRevision)throw Error('Legacy revision changed');
  const residual=JSON.parse(source);
  const key='flowpay_guest_v2:budget';
  const budget=JSON.parse(residual.records[key]??'{}');
  delete budget.finance;
  residual.records[key]=JSON.stringify(budget);
  const split=model.splitCoreWorkspace(residual.records);
  const supporting=splitSupportingRecords(split.records);
  // Install the fence and seed the residual store in the same transaction.
  await db.batch([
    db.prepare(`
      INSERT INTO fp_legacy_fence(owner,workspace)
      SELECT user_id, ? FROM user_data WHERE user_id=? AND data_json=? AND revision=?
      AND EXISTS (SELECT 1 FROM fp_record_workspace WHERE workspace=? AND owner=? AND active=1)
      ON CONFLICT(owner) DO NOTHING
    `).bind(identity.workspace,identity.owner,source,revision,identity.workspace,identity.owner),
    seedCoreWorkspace(db,[identity.workspace,identity.owner],[...split.rows,...supporting]),
    db.prepare(`
      INSERT INTO fp_residual_workspace(workspace,owner,data_json,revision)
      SELECT workspace,owner,?,? FROM fp_legacy_fence WHERE workspace=? AND owner=?
      ON CONFLICT(workspace,owner) DO NOTHING
    `).bind('{"records":{}}',revision,identity.workspace,identity.owner)
  ]);
  const fence=await db.prepare('SELECT workspace FROM fp_legacy_fence WHERE owner=?').bind(identity.owner).first();
  if(fence?.workspace!==identity.workspace)throw Error('Legacy source changed before cutover');
}

export async function rollbackBeforeWrites(db, identity) {
  const scope=[identity.workspace,identity.owner];
  await db.batch([
    db.prepare(`
      UPDATE fp_record_workspace SET active=0 WHERE workspace=? AND owner=?
      AND NOT EXISTS (SELECT 1 FROM fp_finance_request WHERE workspace=? AND owner=?)
      AND NOT EXISTS (SELECT 1 FROM fp_residual_workspace AS r WHERE r.workspace=? AND r.owner=?
        AND r.revision<>fp_record_workspace.source_revision)
    `).bind(...scope,...scope,...scope),
    db.prepare(`
      DELETE FROM fp_core_record WHERE workspace=? AND owner=?
      AND EXISTS (SELECT 1 FROM fp_record_workspace WHERE workspace=? AND owner=? AND active=0)
    `).bind(...scope,...scope),
    db.prepare(`
      DELETE FROM fp_residual_workspace WHERE workspace=? AND owner=?
      AND EXISTS (SELECT 1 FROM fp_record_workspace WHERE workspace=? AND owner=? AND active=0)
    `).bind(...scope,...scope),
    db.prepare(`
      DELETE FROM fp_legacy_fence WHERE workspace=? AND owner=?
      AND EXISTS (SELECT 1 FROM fp_record_workspace WHERE workspace=? AND owner=? AND active=0)
    `).bind(...scope,...scope)
  ]);
  const fence=await db.prepare('SELECT workspace FROM fp_legacy_fence WHERE owner=?').bind(identity.owner).first();
  if(fence?.workspace===identity.workspace)throw Error('Targeted writes require reviewed reconciliation');
}

export async function buildRecoverySnapshot(db, identity, residual) {
  const scope=[identity.workspace,identity.owner];
  const backup=await recoverSource(db,identity);
  const key='flowpay_guest_v2:budget';
  const base=JSON.parse(backup.source);
  if(!residual?.records||typeof residual.records[key]!=='string')throw Error('Recovery requires a complete residual snapshot');
  const records={...residual.records};
  const budget=JSON.parse(records[key]);
  const {results:current}=await db.prepare(`
    SELECT kind,id,value FROM fp_finance_record WHERE workspace=? AND owner=?
    ORDER BY kind,id
  `).bind(...scope).all();
  const original=JSON.parse(base.records[key]??'{}').finance??{};
  const entries=new Map((original.entries??[]).map(([id])=>[id,null]));
  const rules=new Map((original.rules??[]).map(({id})=>[id,null]));
  for(const record of current)(record.kind==='override'?entries:rules).set(record.id,JSON.parse(record.value));
  const {results:sequences}=await db.prepare(`
    SELECT sequence FROM fp_finance_event WHERE workspace=? AND owner=? ORDER BY sequence
  `).bind(...scope).all();
  const history=[];
  for(const {sequence} of sequences){
    const entry=await readMigratedEvent(db,identity,sequence);
    if(!entry)throw Error('Recovery requires an active record workspace');
    history.push(entry);
  }
  const reversed=new Set(history.filter(entry=>entry.op==='undo').map(entry=>entry.target));
  for(const entry of history)if(reversed.has(entry.id))entry.undone=true;
  budget.finance={...original,entries:[...entries].filter(([,value])=>value!==null),
    rules:[...rules.values()].filter(Boolean),history};
  records[key]=JSON.stringify(budget);
  // Export only. The caller must freeze both writers and verify the source
  // revisions before using this snapshot to recover a deployment.
  return {records, legacyRevision:backup.revision};
}
