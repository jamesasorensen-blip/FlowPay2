// Only an offline operator can insert a grant. The nonce binds a click to one
// approval, even after a timeout or a later approval for the same connection.
const candidate = `FROM real_banking_cooldowns r
  CROSS JOIN bank_connections c JOIN plaid_sync_jobs j ON j.connection_id=c.id
  WHERE r.resource GLOB 'restore:*' AND length(r.resource)=44
    AND r.action='allow:'||c.id||':'||j.generation||':'||j.processed_generation
    AND r.expires_at BETWEEN unixepoch()+1 AND unixepoch()+300
    AND c.user_id=? AND c.institution_id IS NOT NULL AND c.last_synced_at IS NOT NULL
    AND length(c.sync_cursor)>0 AND COALESCE(j.last_error_code,'') IN ('','SYNC_UNAVAILABLE')
    AND j.next_attempt_at<=unixepoch()
    AND EXISTS(SELECT 1 FROM bank_accounts WHERE connection_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM plaid_sync_jobs WHERE lease_until>unixepoch())
    AND NOT EXISTS(SELECT 1 FROM real_banking_cooldowns x
      WHERE x.resource GLOB 'restore:*' AND x.expires_at>unixepoch()
      AND (x.resource<>r.resource OR x.action<>r.action))
    AND NOT EXISTS(SELECT 1 FROM real_banking_cooldowns x
      WHERE x.resource=r.resource AND x.action LIKE 'spent:%')`;

export async function offeredGrant(env, owner) {
  if (!env.restoring || !env.financialOnly || !env.directInbox) return null;
  return env.DB.prepare(`SELECT c.id, r.resource ${candidate}`).bind(owner).first();
}

export async function claimGrant(env, owner, connection, resource) {
  if (!env.controlledRequest || !env.bankingSession || typeof resource !== 'string' ||
      !/^restore:[a-f0-9-]{36}$/.test(resource)) return null;
  // Consume before any outbound work. Never refund ambiguous attempts.
  return env.DB.prepare(`UPDATE real_banking_cooldowns
    SET action='spent:'||substr(action,7)
    WHERE resource=? AND action IN (SELECT r.action ${candidate} AND c.id=? AND r.resource=?)
    RETURNING action,expires_at`).bind(resource,owner,connection,resource).first();
}
