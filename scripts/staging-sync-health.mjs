// Generate one read-only D1 query. This script never connects to a database.
import { pathToFileURL } from 'node:url';

export function buildSyncHealthQuery(testerId) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(testerId || '')) {
    throw new Error('Provide the currently authorized staging tester UUID.');
  }
  return `WITH scoped AS (
  SELECT j.*, unixepoch() AS observed_at
  FROM plaid_sync_jobs j
  JOIN bank_connections c ON c.id = j.connection_id
  WHERE c.user_id = '${testerId}'
), pending AS (
  SELECT * FROM scoped WHERE generation > processed_generation
)
SELECT
  unixepoch() AS observed_at,
  (SELECT COUNT(*) FROM scoped) AS total_jobs,
  COUNT(*) AS pending_jobs,
  COALESCE(SUM(last_error_code = 'ITEM_LOGIN_REQUIRED'), 0) AS reconnect_required,
  COALESCE(SUM(COALESCE(last_error_code, '') <> 'ITEM_LOGIN_REQUIRED'
    AND next_attempt_at > observed_at), 0) AS retry_waiting,
  COALESCE(SUM(COALESCE(last_error_code, '') <> 'ITEM_LOGIN_REQUIRED'
    AND next_attempt_at <= observed_at AND lease_until <= observed_at), 0) AS runnable_jobs,
  COALESCE(SUM(lease_until > observed_at), 0) AS leased_jobs,
  COALESCE(SUM(lease_until > 0 AND lease_until <= observed_at
    AND COALESCE(lease_token, '') <> ''), 0) AS expired_leases,
  COALESCE(MAX(CASE WHEN COALESCE(last_error_code, '') <> 'ITEM_LOGIN_REQUIRED'
    AND next_attempt_at > 0 AND next_attempt_at <= observed_at
    AND lease_until <= observed_at THEN observed_at - next_attempt_at ELSE 0 END), 0)
    AS max_scheduled_delay_seconds,
  COALESCE(SUM(COALESCE(last_error_code, '') <> 'ITEM_LOGIN_REQUIRED'
    AND next_attempt_at = 0 AND lease_until <= observed_at), 0) AS runnable_without_due_timestamp
FROM pending;`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/staging-sync-health.mjs TESTER_UUID');
    console.log(buildSyncHealthQuery(process.argv[2]));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
