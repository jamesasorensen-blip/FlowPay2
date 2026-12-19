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

// Only migration destinations are writable during a legacy-to-record cutover.
// This profile requires an attested legacy-only predecessor and exclusive admin
// custody. Never use it for a previously record-enabled deployment.
const targets = new Set(['fp_core_record','fp_finance_event','fp_finance_record',
  'fp_legacy_chunk','fp_legacy_fence','fp_record_workspace','fp_residual_workspace']);
export const migrationTargets = guards.filter(g=>targets.has(g.table));
export const retained = guards.filter(g=>!targets.has(g.table));

export function verifyGuards(schema, migration=false) {
  const expected=migration ? retained : guards;
  const known = schema.filter(r=>r.type==='table').map(r=>r.name).sort();
  const active = schema.filter(r=>r.type==='trigger' && r.name.startsWith('maintenance_stop_'));
  if (known.join() !== [...tables].sort().join() || active.length!==expected.length ||
      !expected.every(g=>active.some(r=>r.name===g.name && r.sql===g.install)))
    throw Error('Incomplete maintenance barrier or schema drift');
}

// Input is the results array of a single read-only query. No access to
// credentials or the database. This checks the barrier, not operator custody.
export const inspection = `SELECT type,name,sql,
  (SELECT count(*) FROM plaid_sync_jobs WHERE lease_until>unixepoch()) AS live_leases
  FROM sqlite_schema WHERE type IN ('table','trigger')
  AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'`;

export function verifyDrain(rows, migration=false) {
  verifyGuards(rows,migration);
  if (rows.some(row=>row.live_leases!==0)) throw Error('Lease drain incomplete');
}

if (import.meta.main) {
  const action = process.argv[2];
  if (action==='inspect') console.log(inspection+';');
  else if (['verify','verify-migration'].includes(action)) {
    verifyDrain(JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,'')), action==='verify-migration');
    console.log('Requested guard profile verified and no live leases');
  } else if (['open-targets','close-targets'].includes(action)) {
    console.log(migrationTargets.map(g=>(action==='open-targets'?g.release:g.install)+';').join('\n'));
  } else {
    if (!['install','release'].includes(action)) throw Error('Expected install, inspect, verify or release');
    console.log(guards.map(g=>g[action]+';').join('\n'));
  }
}
