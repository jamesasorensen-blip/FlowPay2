import model from '../../scripts/private-banking-model.js';
import {splitSupportingRecords,readCoreWorkspace} from '../local-record-storage/core-workspace.mjs';
import {verifyHistory,recoverSource} from '../local-record-storage/migration.mjs';
import {sql} from '../local-record-storage/wrangler-d1.mjs';

const seed=`INSERT INTO fp_core_record(workspace,owner,kind,id,position,value)
 SELECT ?,?,json_extract(value,'$.kind'),json_extract(value,'$.id'),json_extract(value,'$.position'),json_extract(value,'$.value')
 FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM fp_legacy_fence WHERE owner=?)
 ON CONFLICT(workspace,owner,kind,id) DO NOTHING`;

function unpack(source){
  const {records}=JSON.parse(source);
  const budget=JSON.parse(records[model.budgetKey]??'{}');
  const finance=budget.finance??{};
  delete budget.finance;
  records[model.budgetKey]=JSON.stringify(budget);
  return {records,finance};
}

// Precompute every chunk before the first staging write. Include literal quoting,
// multibyte text, separators and the complete SQL envelope in the budget.
export function corePlan(identity,source){
  const {records}=unpack(source);
  const split=model.splitCoreWorkspace(records);
  const rows=[...split.rows,...splitSupportingRecords(split.records)];
  const args=json=>[identity.workspace,identity.owner,json,identity.owner];
  const overhead=Buffer.byteLength(sql(seed,args('[]'))+';\n');
  const chunks=[];
  let group=[],size=overhead;
  for(const row of rows){
    const json=JSON.stringify(row);
    const bytes=Buffer.byteLength(json.replaceAll("'","''"));
    if(bytes+overhead>90000)throw Error('D1 individual core record too large');
    if(size+bytes+1>90000){chunks.push(args('['+group.join(',')+']'));group=[];size=overhead;}
    size+=bytes+Number(group.length>0);
    group.push(json);
  }
  if(group.length)chunks.push(args('['+group.join(',')+']'));
  for(const chunk of chunks)sql(seed,chunk);
  return {chunks,rows};
}

export async function stageCore(db,identity,backup,plan,stopAfter=Infinity){
  const scope=[identity.workspace,identity.owner];
  for(const [index,args] of plan.chunks.entries()){
    await db.prepare(seed).bind(...args).run();
    if(index+1===stopAfter)return false;
  }
  await db.prepare(`INSERT INTO fp_residual_workspace(workspace,owner,data_json,revision)
    SELECT ?,?,'{"records":{}}',? WHERE NOT EXISTS (SELECT 1 FROM fp_legacy_fence WHERE owner=?)
    ON CONFLICT(workspace,owner) DO NOTHING`).bind(...scope,backup.revision,identity.owner).run();
  return true;
}

export async function verifyEquivalence(db,identity,backup){
  const scope=[identity.workspace,identity.owner];
  const archived=await recoverSource(db,identity);
  if(archived.source!==backup.source||archived.revision!==backup.revision)throw Error('Source archive mismatch');
  const {records,finance}=unpack(backup.source);
  const current=await readCoreWorkspace(db,identity);
  if(!current||current.revision!==backup.revision||!model.sameCoreWorkspace(records,current.data.records))
    throw Error('Financial workspace equivalence failed');
  const expected=corePlan(identity,backup.source);
  const remainingCore=new Map(expected.rows.map(row=>[JSON.stringify([row.kind,row.id]),row]));
  const {results:stored}=await db.prepare('SELECT kind,id,position,value FROM fp_core_record WHERE workspace=? AND owner=?').bind(...scope).all();
  if(stored.length!==expected.rows.length)throw Error('Financial core count mismatch');
  for(const row of stored){
    const key=JSON.stringify([row.kind,row.id]),original=remainingCore.get(key);
    if(!original||original.position!==row.position||JSON.stringify(original.value)!==JSON.stringify(JSON.parse(row.value)))
      throw Error('Financial core identity, order or value mismatch');
    remainingCore.delete(key);
  }
  const overrides=finance.entries??[],rules=finance.rules??[];
  for(const [kind,list] of [['override',overrides],['rule',rules.map(rule=>[rule.id,rule])]]){
    const remaining=new Map(list);
    if(remaining.size!==list.length)throw Error('Financial duplicate ID');
    let cursor='';
    for(;;){
      const {results}=await db.prepare(`SELECT id,value,revision FROM fp_finance_record
        WHERE workspace=? AND owner=? AND kind=? AND id>? ORDER BY id LIMIT 100`).bind(...scope,kind,cursor).all();
      for(const row of results){
        if(row.id<=cursor||row.revision!==1||row.value!==JSON.stringify(remaining.get(row.id))||!remaining.delete(row.id))
          throw Error('Financial record verification failed');
        cursor=row.id;
      }
      if(results.length<100)break;
    }
    if(remaining.size)throw Error('Financial records missing');
  }
  const historyCount=await verifyHistory(db,identity,finance.history??[]);
  return {recordCount:stored.length,overrideCount:overrides.length,ruleCount:rules.length,historyCount,revision:current.revision};
}

// Only this statement publishes. Until then both the Worker and financeActive
// require a fence, and legacy changes invalidate the compare-and-set.
export async function publish(db,identity,backup){
  const scope=[identity.workspace,identity.owner];
  await db.prepare(`INSERT INTO fp_legacy_fence(owner,workspace)
    SELECT u.user_id,w.workspace FROM user_data u JOIN fp_record_workspace w ON w.owner=u.user_id
    JOIN fp_residual_workspace r ON r.owner=w.owner AND r.workspace=w.workspace
    WHERE w.workspace=? AND w.owner=? AND w.active=1 AND w.fence_required=1
      AND w.source_digest=? AND w.source_revision=? AND r.revision=u.revision AND u.revision=w.source_revision
      AND u.data_json=(SELECT group_concat(value,'') FROM
        (SELECT value FROM fp_legacy_chunk WHERE workspace=? AND owner=? AND stream='workspace' ORDER BY part))
    ON CONFLICT(owner) DO NOTHING`).bind(...scope,backup.sourceDigest,backup.revision,...scope).run();
  const fence=await db.prepare('SELECT workspace FROM fp_legacy_fence WHERE owner=?').bind(identity.owner).first();
  if(fence?.workspace!==identity.workspace)throw Error('Legacy source changed before cutover');
}
