// Private transport only. No partial document is a writable workspace.
export async function workspacePage(db,{workspace,owner},core,accept) {
  const cursor=/^application\/vnd\.flowpay\.workspace-v1\+json(?:;offset=(\d+);revision=(\d+);storage=(core|legacy))?$/.exec(accept);
  if(!cursor)return null;
  const offset=Number(cursor[1]??0);
  if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(Number(cursor[2]??0)))return {conflict:true};
  const storage=core?'core':'legacy';
  if(cursor[3]&&cursor[3]!==storage)return {conflict:true};
  let row,part,next=null;
  if(core){
    const scope=[workspace,owner];
    // Snapshot metadata and rows together. Bound the window before summing.
    // A single oversized record must still make progress.
    const [meta,items]=await db.batch([
      db.prepare('SELECT revision,updated_at FROM fp_residual_workspace WHERE workspace=? AND owner=?').bind(...scope),
      db.prepare(`WITH candidates AS (
        SELECT kind,id,position,value FROM fp_core_record WHERE workspace=? AND owner=?
        ORDER BY kind,position,id LIMIT 128 OFFSET ?
      ), sized AS (
        SELECT *, sum(length(CAST(value AS BLOB))+length(CAST(id AS BLOB))+64)
          OVER (ORDER BY kind,position,id) AS bytes,
          row_number() OVER (ORDER BY kind,position,id) AS ordinal FROM candidates
      )
      SELECT kind,id,value FROM sized WHERE ordinal=1 OR bytes<=98304 ORDER BY ordinal`).bind(...scope,offset)
    ]);
    row=meta.results[0];
    part=items.results;
    if(part.length)next=offset+part.length;
  }else{
    row=await db.prepare(`SELECT revision,updated_at,substr(data_json,?,96000) AS part,
      length(data_json) AS total FROM user_data WHERE user_id=?`).bind(offset+1,owner).first();
    if(!row&&!cursor[1])return {exists:false,data:null,revision:0,updated_at:null};
    part=row?.part;
    if(offset+96000<row?.total)next=offset+96000;
  }
  if(!row||(cursor[2]&&Number(cursor[2])!==row.revision))return {conflict:true};
  return {exists:true,revision:row.revision,updated_at:row.updated_at,page:{storage,offset,part,next}};
}
