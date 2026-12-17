import {digest} from './finance.mjs';

const size=100;
const failure=(status,message)=>Object.assign(Error(message),{status});
const categories={
  incoming:new Set(['payroll','p2p','transfer','refund','deposit']),
  outgoing:new Set(['bill','online','store','p2p','transfer','expense'])
};

function validRow(row){
  if(!row||typeof row.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.date))return false;
  const date=new Date(row.date);
  return Number.isFinite(+date)&&date.toISOString().slice(0,10)===row.date&&
    typeof row.description==='string'&&!!row.description.trim()&&row.description.length<=240&&
    Number.isSafeInteger(row.signedCents)&&row.signedCents!==0&&Math.abs(row.signedCents)<=1_000_000_000&&
    categories[row.signedCents>0?'incoming':'outgoing'].has(row.kind)&&typeof row.employer==='string'&&
    row.employer.length<=120&&(row.kind!=='payroll'||!!row.employer.trim());
}
const fields=({date,description,signedCents,kind,employer})=>({date,description,signedCents,kind,employer});

export async function writeStatementImport(db,{workspace,owner},request){
  const {id,total,part,rows,revision}=request;
  if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||!Number.isInteger(total)||total<1||total>5000){
    throw failure(400,'Invalid statement import');
  }
  const scope=[workspace,owner,id];
  const jobQuery='SELECT total,revision FROM fp_statement_import WHERE workspace=? AND owner=? AND id=?';
  let job=await db.prepare(jobQuery).bind(...scope).first();
  if(job&&job.total!==total)throw failure(409,'Import contents changed');
  if(job?.revision!=null)return {revision:job.revision,received:total};
  if(part!==undefined){
    if(!Number.isInteger(part)||part<0||part>=Math.ceil(total/size)||!Array.isArray(rows)||
      rows.length!==Math.min(size,total-part*size)||!rows.every(validRow)){
      throw failure(400,'Invalid statement rows');
    }
    const payload=JSON.stringify(rows.map(fields));
    await db.batch([
      db.prepare(`INSERT INTO fp_statement_import(workspace,owner,id,total)
        SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM fp_residual_workspace WHERE workspace=? AND owner=?)
        ON CONFLICT DO NOTHING`).bind(...scope,total,workspace,owner),
      db.prepare(`INSERT INTO fp_statement_import_chunk
        SELECT ?,?,?,?,? WHERE EXISTS (
          SELECT 1 FROM fp_statement_import WHERE workspace=? AND owner=? AND id=? AND total=? AND revision IS NULL)
        ON CONFLICT DO NOTHING`).bind(...scope,part,payload,...scope,total)
    ]);
    job=await db.prepare(jobQuery).bind(...scope).first();
    if(job?.revision!=null)return {revision:job.revision,received:total};
    const chunk=await db.prepare('SELECT payload FROM fp_statement_import_chunk WHERE workspace=? AND owner=? AND id=? AND part=?')
      .bind(...scope,part).first();
    if(chunk?.payload!==payload)throw failure(409,'Import chunk changed');
    return {received:Math.min(total,(part+1)*size)};
  }
  if(!job||!Number.isSafeInteger(revision)||revision<0)throw failure(400,'Invalid import finalization');
  const {results}=await db.prepare('SELECT part,payload FROM fp_statement_import_chunk WHERE workspace=? AND owner=? AND id=? ORDER BY part')
    .bind(...scope).all();
  const staged=results.flatMap(row=>JSON.parse(row.payload));
  if(staged.length!==total||await digest(JSON.stringify(staged))!==id){
    job=await db.prepare(jobQuery).bind(...scope).first();
    if(job?.revision!=null)return {revision:job.revision,received:total};
    throw failure(409,'Import is incomplete or differs from the selected statement rows');
  }
  const guard=`EXISTS (SELECT 1 FROM fp_statement_import WHERE workspace=? AND owner=? AND id=? AND revision IS NULL)
    AND EXISTS (SELECT 1 FROM fp_residual_workspace WHERE workspace=? AND owner=? AND revision=?)
    AND (SELECT count(*) FROM fp_core_record WHERE workspace=? AND owner=? AND kind='statementTransactions')+?<=5000`;
  await db.batch([
    db.prepare(`INSERT INTO fp_core_record(workspace,owner,kind,id,position,value)
      SELECT ?,?,'statementTransactions',
        'statement-'||chunk.id||'-'||(chunk.part*100+row.key),
        (SELECT COALESCE(max(position)+1,0) FROM fp_core_record WHERE workspace=? AND owner=? AND kind='statementTransactions')
          +chunk.part*100+row.key,
        json_set(row.value,'$.id','statement-'||chunk.id||'-'||(chunk.part*100+row.key))
      FROM fp_statement_import_chunk AS chunk, json_each(chunk.payload) AS row
      WHERE chunk.workspace=? AND chunk.owner=? AND chunk.id=? AND ${guard}`)
      .bind(workspace,owner,workspace,owner,...scope,...scope,workspace,owner,revision,workspace,owner,total),
    db.prepare(`UPDATE fp_statement_import SET revision=?
      WHERE workspace=? AND owner=? AND id=? AND revision IS NULL
      AND changes()=?`).bind(revision+1,...scope,total),
    db.prepare(`UPDATE fp_residual_workspace SET revision=revision+1,updated_at=CURRENT_TIMESTAMP
      WHERE workspace=? AND owner=? AND revision=? AND changes()=1`).bind(workspace,owner,revision),
    db.prepare(`DELETE FROM fp_statement_import_chunk WHERE workspace=? AND owner=? AND id=?
      AND EXISTS (SELECT 1 FROM fp_statement_import WHERE workspace=? AND owner=? AND id=? AND revision IS NOT NULL)`)
      .bind(...scope,...scope)
  ]);
  job=await db.prepare(jobQuery).bind(...scope).first();
  if(job?.revision==null)throw failure(409,'Workspace changed or the 5,000-row statement limit was reached');
  return {revision:job.revision,received:total};
}
