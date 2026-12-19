const encoder = new TextEncoder();
const idPattern = /^[a-zA-Z0-9:_-]{1,160}$/;
const kinds = new Set(['override','rule']);

export async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', typeof value==='string'?encoder.encode(value):value);
  const view=new Uint8Array(bytes);
  if(view.toHex)return view.toHex();
  return Array.from(view, byte => byte.toString(16).padStart(2,'0')).join('');
}

const size = value => encoder.encode(value).byteLength;
const error = (status, message) => Object.assign(new Error(message), {status});
const jsonObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

function key(value) {
  if (typeof value !== 'string' || !idPattern.test(value)) throw error(400,'Invalid record identifier');
  return value;
}

function scope(identity) {
  if (!identity?.owner || !identity?.workspace) throw error(401,'Authenticated workspace required');
  return [key(identity.workspace),key(identity.owner)];
}

export async function applyCorrection(db, identity, request) {
  const owner = scope(identity);
  const id = key(request?.id);
  const {changes, event} = request;
  if (!Array.isArray(changes) || !changes.length || changes.length > 25 ||
      !jsonObject(event) || event.id !== id || event.v !== 1 ||
      !['change','undo'].includes(event.op) || !Number.isFinite(Date.parse(event.time))) {
    throw error(400,'Invalid correction');
  }
  const keys = new Set();
  for (const change of changes) {
    if (!jsonObject(change) || !kinds.has(change.kind) || !Number.isSafeInteger(change.revision) || change.revision<0 ||
        !(change.value===null || jsonObject(change.value))) throw error(400,'Invalid record mutation');
    const identifier = change.kind + ':' + key(change.id);
    if (keys.has(identifier)) throw error(400,'Duplicate record mutation');
    keys.add(identifier);
  }
  const serialized = JSON.stringify(changes), audit = JSON.stringify(event);
  if (size(serialized)+size(audit)>64*1024) throw error(413,'Correction is too large');
  const hash = await digest('['+serialized+','+audit+']');
  try {
    await db.prepare('INSERT INTO fp_finance_request(workspace,owner,id,digest,changes,event) VALUES (?,?,?,?,?,?) ON CONFLICT(workspace,owner,id) DO NOTHING')
      .bind(...owner,id,hash,serialized,audit).run();
  } catch (failure) {
    if (/FP_RECORD_CONFLICT|FP_UNDO_CONFLICT/.test(String(failure))) throw error(409,'Record revision changed');
    if (String(failure).includes('FP_WORKSPACE_INACTIVE')) throw error(409,'Record storage is inactive');
    throw failure;
  }
  const stored = await db.prepare('SELECT digest FROM fp_finance_request WHERE workspace=? AND owner=? AND id=?')
    .bind(...owner,id).first();
  if (stored?.digest !== hash) throw error(409,'Correction identifier was already used');
  return {id, revisions:changes.map(({kind,id,revision})=>({kind,id,revision:revision+1}))};
}

export async function readRecord(db, identity, kind, id) {
  const owner = scope(identity);
  if (!kinds.has(kind)) throw error(400,'Invalid record kind');
  const record = await db.prepare(`
    SELECT revision,value FROM fp_finance_record WHERE workspace=? AND owner=? AND kind=? AND id=?
    AND EXISTS (SELECT 1 FROM fp_record_workspace WHERE workspace=? AND owner=? AND active=1)
  `).bind(...owner,kind,key(id),...owner).first();
  return record ? {revision:record.revision,value:JSON.parse(record.value)} : null;
}

export async function readHistory(db, identity, before=Number.MAX_SAFE_INTEGER, limit=50) {
  const owner = scope(identity);
  if (!Number.isSafeInteger(before) || before<1 || !Number.isInteger(limit) || limit<1 || limit>50) {
    throw error(400,'Invalid history page');
  }
  const {results} = await db.prepare(`
    SELECT current.sequence,current.payload,EXISTS (
      SELECT 1 FROM fp_finance_event AS undo INDEXED BY fp_finance_undo_target
      WHERE undo.workspace=current.workspace AND undo.owner=current.owner
      AND json_extract(undo.payload,'$.op')='undo' AND json_extract(undo.payload,'$.target')=current.id
    ) AS undone FROM fp_finance_event AS current WHERE current.workspace=? AND current.owner=? AND current.sequence<?
    AND EXISTS (SELECT 1 FROM fp_record_workspace WHERE workspace=? AND owner=? AND active=1)
    ORDER BY sequence DESC LIMIT ?
  `).bind(...owner,before,...owner,limit+1).all();
  const page = results.slice(0,limit);
  return {events:page.map(row=>({...JSON.parse(row.payload),...(row.undone?{undone:true}:{})})), next:results.length>limit?page.at(-1).sequence:null};
}

export async function financeActive(db, identity) {
  const owner=scope(identity);
  return Boolean(await db.prepare(`
    SELECT 1 FROM fp_record_workspace AS w WHERE workspace=? AND owner=? AND active=1
    AND (fence_required=0 OR EXISTS (
      SELECT 1 FROM fp_legacy_fence AS f WHERE f.owner=w.owner AND f.workspace=w.workspace))
  `).bind(...owner).first());
}

export async function readFinancePage(db, identity, kind, after='') {
  const owner=scope(identity);
  if(!kinds.has(kind)||after&&!idPattern.test(after))throw error(400,'Invalid record cursor');
  if(!await financeActive(db,identity))throw error(409,'Record storage is inactive');
  const {results}=await db.prepare(`
    SELECT id,revision,value FROM fp_finance_record WHERE workspace=? AND owner=? AND kind=? AND id>?
    ORDER BY id LIMIT 101
  `).bind(...owner,kind,after).all();
  const rows=results.slice(0,100);
  return {rows:rows.map(row=>({...row,value:JSON.parse(row.value)})),next:results.length>100?rows.at(-1).id:null};
}
