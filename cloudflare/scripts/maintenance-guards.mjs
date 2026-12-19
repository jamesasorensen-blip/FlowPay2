// Offline only. Never connect to D1. Generate from the reviewed table manifest,
// not untrusted schema strings. No legacy fence or data changes.
import {readFileSync} from 'node:fs';

export const tables = `bank_accounts bank_balance_observations bank_connections
bank_transaction_changes bank_transactions fp_core_record fp_finance_event
fp_finance_record fp_finance_request fp_legacy_chunk fp_legacy_fence
fp_record_workspace fp_residual_workspace fp_statement_import fp_statement_import_chunk
plaid_sync_commit_fence plaid_sync_jobs plaid_webhook_receipts private_banking_access
private_banking_sessions real_banking_cooldowns real_banking_settings
real_live_balance_requests real_live_balance_snapshots security_audit_log
user_consents user_data users`.split(/\s+/);

export const guards = tables.flatMap(table => ['INSERT','UPDATE','DELETE'].map(op => {
  const name = 'maintenance_stop_'+table+'_'+op;
  return {name, table,
    install:`CREATE TRIGGER ${name} BEFORE ${op} ON ${table} BEGIN SELECT RAISE(ABORT,'banking maintenance'); END`,
    release:`DROP TRIGGER ${name}`};
}));

export function verifyGuards(schema) {
  const known = schema.filter(r=>r.type==='table').map(r=>r.name).sort();
  const active = schema.filter(r=>r.type==='trigger' && r.name.startsWith('maintenance_stop_'));
  if (known.join() !== [...tables].sort().join() || active.length!==guards.length ||
      !guards.every(g=>active.some(r=>r.name===g.name && r.sql===g.install)))
    throw Error('Incomplete maintenance barrier or schema drift');
}

// Input is the results array of a single read-only query. No access to
// credentials or the database. This checks the barrier, not operator custody.
export const inspection = `SELECT type,name,sql,
  (SELECT count(*) FROM plaid_sync_jobs WHERE lease_until>unixepoch()) AS live_leases
  FROM sqlite_schema WHERE type IN ('table','trigger')
  AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'`;

export function verifyDrain(rows) {
  verifyGuards(rows);
  if (rows.some(row=>row.live_leases!==0)) throw Error('Lease drain incomplete');
}

if (import.meta.main) {
  const action = process.argv[2];
  if (action==='inspect') console.log(inspection+';');
  else if (action==='verify') {
    verifyDrain(JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,'')));
    console.log('All write guards verified and no live leases');
  } else {
    if (!['install','release'].includes(action)) throw Error('Expected install, inspect, verify or release');
    console.log(guards.map(g=>g[action]+';').join('\n'));
  }
}
