import {terminalEvent, suspended} from './terminal-sync.mjs';
import { applyVerifiedReceipt } from './staging-worker.mjs';

export async function paused(env) {
  const flag = env.PRIVATE_BANKING_MAINTENANCE;
  if (flag !== undefined && flag !== 'false') return true;
  // An interrupted exit with the inbox still attached must not bypass replay.
  if (!env.MAINTENANCE_WEBHOOK_DB) return false;
  try {
    const state = await env.MAINTENANCE_WEBHOOK_DB.prepare(
      'SELECT mode FROM maintenance_control WHERE id=1').first();
    return state?.mode !== 'direct';
  } catch { return true; }
}

function inbox(env) {
  const db = env.MAINTENANCE_WEBHOOK_DB;
  if (!db || db === env.DB || !['true','false',undefined].includes(env.PRIVATE_BANKING_MAINTENANCE))
    throw Error('Maintenance inbox unavailable');
  return db;
}

// The insert and routing decision serialize with the last replay checkpoint.
// No decisions based on a cached mode or an earlier read.
export async function retain(env, connection, event, fingerprint) {
  const db = inbox(env);
  const [insert, state] = await db.batch([
    db.prepare(`INSERT INTO deliveries(fingerprint,connection_id,kind,code,login_error)
      SELECT ?,?,?,?,? FROM maintenance_control WHERE id=1 AND ${env.financialOnly && !env.restoring ? "mode='hold'" : "mode IN ('hold','replay')"}
      ON CONFLICT(fingerprint) DO NOTHING`).bind(fingerprint,connection.id,
        event.webhook_type,event.webhook_code === 'ERROR' && terminalEvent(event)
          ? 'ERROR:' + terminalEvent(event) : event.webhook_code,Number(event.error?.error_code==='ITEM_LOGIN_REQUIRED')),
    db.prepare(`SELECT mode, EXISTS(SELECT 1 FROM deliveries WHERE fingerprint=?) AS stored
      FROM maintenance_control WHERE id=1`).bind(fingerprint)
  ]);
  const row = state.results?.[0];
  if (insert.success === false || !row) throw Error('Inbox commit unavailable');
  if (env.financialOnly && !env.restoring && row.mode !== 'hold') throw Error('Inbox hold required');
  if (row.stored) return;
  if (row.mode !== 'direct') throw Error('Missing durable delivery');
  await applyVerifiedReceipt(env,connection,event,fingerprint,true);
}

// No public replay endpoint. A separate operator action on the isolated DB
// authorizes replay. A crash between DBs repeats the same production receipt.
// Bound CPU per scheduled invocation. A fresh head read on each iteration
// preserves ordering even with overlapping invocations. Never preclaim rows.
const REPLAY_LIMIT = 6;
export async function maintenanceTick(env) {
  const db = inbox(env);
  for (let i=0; i<REPLAY_LIMIT; i++) {
    const row = await db.prepare(`SELECT mode,d.seq,d.kind,d.code,d.reviewed,d.login_error,
      d.connection_id,d.fingerprint,EXISTS(SELECT 1 FROM deliveries
        WHERE applied IS NULL AND seq>d.seq) AS more FROM maintenance_control
      LEFT JOIN deliveries d ON d.seq=(SELECT min(seq) FROM deliveries WHERE applied IS NULL)
      WHERE maintenance_control.id=1`).first();
    if (!row) throw Error('Missing maintenance state');
    if (row.mode !== 'replay') return;
    if (row.seq == null) break;
    // Delivery order is not evidence that a provider-side login issue was
    // resolved. Never automatically clear a lock or reset a retry on replay.
    if (row.kind==='ITEM' && row.code==='LOGIN_REPAIRED' && !row.reviewed)
      throw Error('Repair needs operator reconciliation');
    const terminal = row.code.startsWith('ERROR:') && suspended(row.code.slice(6)) && row.code.slice(6);
    const event = {webhook_type:row.kind, webhook_code:terminal ? 'ERROR' : row.code,
      error:terminal ? {error_code:terminal} : row.login_error ? {error_code:'ITEM_LOGIN_REQUIRED'} : null};
    await applyVerifiedReceipt(env,{id:row.connection_id},event,row.fingerprint,true);
    await db.prepare('UPDATE deliveries SET applied=unixepoch() WHERE seq=? AND applied IS NULL')
      .bind(row.seq).run();
    // This hint can only defer exit. Recheck for arrivals in the atomic flip.
    if (!row.more) break;
    if (i+1===REPLAY_LIMIT) return;
  }
  await db.prepare(`UPDATE maintenance_control SET mode='direct'
    WHERE id=1 AND mode='replay' AND NOT EXISTS
      (SELECT 1 FROM deliveries WHERE applied IS NULL)`).run();
}
