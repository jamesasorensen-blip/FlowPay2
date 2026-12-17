import model from '../../scripts/private-banking-model.js';

const {coreKinds,splitCoreWorkspace,restoreCoreWorkspace,validCoreChangeId}=model;

export function splitSupportingRecords(records) {
  const budget=JSON.parse(records[model.budgetKey]??'{}');
  return [
    ...Object.entries(budget).map(([id,value])=>({kind:'budgetField',id,position:0,value:{value}})),
    ...Object.entries(records).filter(([key])=>key!==model.budgetKey)
      .map(([id,value])=>({kind:'workspaceField',id,position:0,value:{value}}))
  ];
}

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
    db.prepare('SELECT kind,id,value FROM fp_core_record WHERE workspace=? AND owner=? ORDER BY kind,position,id').bind(...scope)
  ]);
  const row=workspaceResult.results[0];
  if(!row)return null;
  const rows=[],budget=new Map(),entries=new Map();
  for(const record of coreResult.results){
    const value=JSON.parse(record.value);
    if(record.kind==='budgetField')budget.set(record.id,value.value);
    else if(record.kind==='workspaceField')entries.set(record.id,value.value);
    else rows.push({...record,value});
  }
  entries.set(model.budgetKey,JSON.stringify(Object.fromEntries(budget)));
  const data={records:restoreCoreWorkspace(Object.fromEntries(entries),rows)};
  return {...row,data};
}

export async function writeCoreWorkspace(db,{workspace,owner},body) {
  const {revision,changes,budgetChanges=[],workspaceChanges=[]}=body;
  if(body.data!==null)throw Object.assign(Error('Use record changes'),{status:409});
  if(!Number.isSafeInteger(revision)||revision<0||!Array.isArray(changes)||changes.length>5000||
    !Array.isArray(budgetChanges)||!Array.isArray(workspaceChanges)||budgetChanges.length+workspaceChanges.length>500){
    throw Object.assign(Error('Invalid record save'),{status:400});
  }
  function fields(kind,entries,valid){
    const seen=new Set();
    return entries.map(change=>{
      if(!Array.isArray(change)||change.length<1||change.length>2||typeof change[0]!=='string'||
        !change[0]||change[0].length>320||seen.has(change[0])||!valid(...change)){
        throw Object.assign(Error('Invalid workspace field'),{status:400});
      }
      const [id,value]=change;
      seen.add(id);
      return {kind,id,position:0,value:change.length===1?null:{value}};
    });
  }
  const support=[
    ...fields('budgetField',budgetChanges,(key,value)=>{
      if(key==='finance')return false;
      return !model.hasCoreFields({[model.budgetKey]:JSON.stringify({[key]:value??null})});
    }),
    ...fields('workspaceField',workspaceChanges,(key,value)=>{
      if(key===model.budgetKey||!key.startsWith('flowpay_guest_v2:')||(value!==undefined&&typeof value!=='string'))return false;
      try{return !model.hasCoreFields({[key]:value??'{}'});}
      catch{return false;}
    })
  ];
  const scope=[workspace,owner];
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
  const payload=JSON.stringify([...changes,...support]);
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
      UPDATE fp_residual_workspace SET revision=revision+1,updated_at=CURRENT_TIMESTAMP
      WHERE workspace=? AND owner=? AND revision=?
    `).bind(...scope,revision)
  ]);
  if(result[2].meta?.changes!==1)throw Object.assign(Error('Revision conflict'),{status:409});
  return {success:true,revision:revision+1};
}
