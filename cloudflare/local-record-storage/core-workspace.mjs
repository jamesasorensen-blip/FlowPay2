import model from '../../scripts/private-banking-model.js';

const {coreKinds,splitCoreWorkspace,restoreCoreWorkspace,validCoreChangeId}=model;

export function seedCoreWorkspace(db,scope,rows) {
  return db.prepare(`
    INSERT INTO fp_core_record(workspace,owner,kind,id,position,value)
    SELECT ?,?,json_extract(value,'$.kind'),json_extract(value,'$.id'),json_extract(value,'$.position'),json_extract(value,'$.value')
    FROM json_each(?) WHERE EXISTS (
      SELECT 1 FROM fp_legacy_fence WHERE workspace=? AND owner=?
    ) AND NOT EXISTS (SELECT 1 FROM fp_residual_workspace WHERE workspace=? AND owner=?)
  `).bind(...scope,JSON.stringify(rows),...scope,...scope);
}

export async function readCoreWorkspace(db,{workspace,owner}) {
  const scope=[workspace,owner];
  const [workspaceResult, coreResult]=await db.batch([
    db.prepare('SELECT data_json,revision,updated_at FROM fp_residual_workspace WHERE workspace=? AND owner=?').bind(...scope),
    db.prepare('SELECT kind,value FROM fp_core_record WHERE workspace=? AND owner=? ORDER BY kind,position,id').bind(...scope)
  ]);
  const row=workspaceResult.results[0];
  if(!row)return null;
  const data=JSON.parse(row.data_json);
  data.records=restoreCoreWorkspace(data.records,coreResult.results.map(row=>({...row,value:JSON.parse(row.value)})));
  return {...row,data};
}

export async function writeCoreWorkspace(db,{workspace,owner},body) {
  const {revision,changes,budgetChanges=[],workspaceChanges=[]}=body;
  let {data}=body;
  if(!Number.isSafeInteger(revision)||revision<0||
    (data!==null&&(!data?.records||typeof data.records!=='object'||Array.isArray(data.records)))||
    !Array.isArray(changes)||changes.length>5000){
    throw Object.assign(Error('Invalid record save'),{status:400});
  }
  const scope=[workspace,owner];
  if(!Array.isArray(budgetChanges)||!Array.isArray(workspaceChanges)||
    budgetChanges.length+workspaceChanges.length>500||
    (data!==null&&(budgetChanges.length||workspaceChanges.length))){
    throw Object.assign(Error('Invalid workspace changes'),{status:400});
  }
  if(budgetChanges.length||workspaceChanges.length){
    const row=await db.prepare('SELECT data_json FROM fp_residual_workspace WHERE workspace=? AND owner=? AND revision=?')
      .bind(...scope,revision).first();
    if(!row)throw Object.assign(Error('Revision conflict'),{status:409});
    data=JSON.parse(row.data_json);
    const budget=JSON.parse(data.records[model.budgetKey]??'{}');
    function applyFields(target,fields,validKey){
      const entries=new Map(Object.entries(target));
      for(const change of fields){
        if(!Array.isArray(change)||change.length<1||change.length>2||typeof change[0]!=='string'||!validKey(change[0])){
          throw Object.assign(Error('Invalid workspace field'),{status:400});
        }
        const [key,value]=change;
        if(change.length===1)entries.delete(key);
        else entries.set(key,value);
      }
      return Object.fromEntries(entries);
    }
    const nextBudget=applyFields(budget,budgetChanges,key=>key.length<=100);
    data.records=applyFields(data.records,workspaceChanges,key=>key.startsWith('flowpay_guest_v2:')&&key!==model.budgetKey);
    data.records[model.budgetKey]=JSON.stringify(nextBudget);
  }
  if(data!==null){
    let budget,split;
    try{
      split=splitCoreWorkspace(data.records);
      budget=JSON.parse(data.records[model.budgetKey]??'{}');
    }catch{
      throw Object.assign(Error('Invalid workspace fields'),{status:400});
    }
    if(Object.hasOwn(budget,'finance')||model.hasCoreFields(data.records)||split.rows.length||
      Object.keys(data.records).some(key=>!key.startsWith('flowpay_guest_v2:')||typeof data.records[key]!=='string')){
      throw Object.assign(Error('Use the record save protocol'),{status:409});
    }
  }
  const serialized=data===null?null:JSON.stringify(data);
  const keys=new Set();
  for(const change of changes){
    if(!change||!coreKinds.includes(change.kind)||typeof change.id!=='string'||!change.id||
      change.id.length>320||keys.has(JSON.stringify([change.kind,change.id]))||
      (change.value!==null&&(!change.value||typeof change.value!=='object'||
        !validCoreChangeId(change)||!Number.isSafeInteger(change.position)||change.position<0))){
      throw Object.assign(Error('Invalid record change'),{status:400});
    }
    keys.add(JSON.stringify([change.kind,change.id]));
  }
  const guard='EXISTS (SELECT 1 FROM fp_residual_workspace WHERE workspace=? AND owner=? AND revision=?)';
  const payload=JSON.stringify(changes);
  const result=await db.batch([
    db.prepare(`
      DELETE FROM fp_core_record WHERE workspace=? AND owner=? AND ${guard}
      AND (kind,id) IN (SELECT json_extract(value,'$.kind'),json_extract(value,'$.id')
        FROM json_each(?) WHERE json_type(value,'$.value')='null')
    `).bind(...scope,...scope,revision,payload),
    db.prepare(`
      INSERT INTO fp_core_record(workspace,owner,kind,id,position,value)
      SELECT ?,?,json_extract(value,'$.kind'),json_extract(value,'$.id'),json_extract(value,'$.position'),json_extract(value,'$.value')
      FROM json_each(?) WHERE json_type(value,'$.value')='object' AND ${guard}
      ON CONFLICT(workspace,owner,kind,id) DO UPDATE SET position=excluded.position,value=excluded.value
    `).bind(...scope,payload,...scope,revision),
    db.prepare(`
      UPDATE fp_residual_workspace SET data_json=COALESCE(?,data_json),revision=revision+1,updated_at=CURRENT_TIMESTAMP
      WHERE workspace=? AND owner=? AND revision=?
    `).bind(serialized,...scope,revision)
  ]);
  if(result[2].meta?.changes!==1)throw Object.assign(Error('Revision conflict'),{status:409});
  return {success:true,revision:revision+1};
}
