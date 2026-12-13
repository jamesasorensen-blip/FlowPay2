const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function bankingOwnerConfigured(env) {
  return uuid.test(env.BANKING_OWNER_ID) && uuid.test(env.BANKING_STAGING_USER_ID) &&
    env.BANKING_OWNER_ID !== env.BANKING_STAGING_USER_ID;
}

export function verifyBankingClaims(claims, now, enrolling) {
  const allowedLevel = claims.aal === 'aal2' || (enrolling && claims.aal === 'aal1');
  const methods = enrolling ? ['password'] : ['password', 'totp'];
  if (!allowedLevel || claims.is_anonymous !== false ||
      !uuid.test(claims.session_id) || !Number.isSafeInteger(claims.iat) ||
      !Array.isArray(claims.amr) ||
      !methods.every(method => claims.amr.some(entry =>
        entry?.method === method && Number.isSafeInteger(entry.timestamp) &&
        entry.timestamp > 0 && entry.timestamp <= Math.min(now + 60, claims.iat + 60)))) {
    throw Error('Private banking requires password and TOTP in the same session');
  }
  return claims.session_id;
}

export async function bankingAccessState(env, sessionId = '') {
  if (!bankingOwnerConfigured(env)) return null;
  try {
    return await env.DB.withSession('first-primary').prepare(
      `SELECT a.enabled = 1 AND a.ends_at > unixepoch() AS access_open,
        a.enrollment_ends_at > unixepoch() AS enrollment_open,
        s.expires_at > unixepoch() AND s.revoked_at IS NULL AS session_approved,
        s.revoked_at IS NOT NULL AS session_revoked
       FROM private_banking_access a
       LEFT JOIN private_banking_sessions s ON s.owner_id = ? AND s.session_id = ?
       WHERE a.id = 1`
    ).bind(env.BANKING_OWNER_ID, sessionId).first();
  } catch {
    return null;
  }
}

export async function bankSessionIsActive(request, env) {
  const key = env.BANKING_SUPABASE_PUBLISHABLE_KEY;
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key || '')) {
    console.warn('Banking session verification: publishable key missing or invalid');
    return false;
  }
  try {
    const response = await fetch(env.SUPABASE_URL.replace(/\/$/, '') +
      '/rest/v1/rpc/flowpay_banking_session_is_active', {
      method: 'POST',
      // Workers with older compatibility dates reject redirect: 'error'.
      // Manual mode keeps the bearer token on the configured origin.
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: {apikey: key, Authorization: request.headers.get('Authorization'),
        'Content-Type': 'application/json', 'Cache-Control': 'no-store'},
      body: '{}'
    });
    if (!response.ok) {
      console.warn('Banking session verification: upstream HTTP error', response.status);
      return false;
    }
    const active = await response.json();
    if (active !== true) {
      console.warn(active === false
        ? 'Banking session verification: session inactive'
        : 'Banking session verification: unexpected upstream response');
      return false;
    }
    return true;
  } catch (error) {
    console.warn(error?.name === 'TimeoutError' || error?.name === 'AbortError'
      ? 'Banking session verification: request timed out or was aborted'
      : 'Banking session verification: request or response processing failed');
    return false;
  }
}

export function recentTotpTimestamp(claims, now) {
  const stamp = claims.amr?.filter(entry => entry?.method === 'totp' &&
    Number.isSafeInteger(entry.timestamp) && entry.timestamp <= now).reduce((latest, entry) =>
    Math.max(latest, entry.timestamp), 0) ?? 0;
  return stamp >= now - 300 ? stamp : null;
}

export async function approveBankingSession(env, sessionId, totpAt) {
  if (env.BANKING_SELF_SERVICE_APPROVAL !== 'true' || !bankingOwnerConfigured(env) ||
      !uuid.test(sessionId) || !Number.isSafeInteger(totpAt)) return false;
  const result = await env.DB.prepare(
    `INSERT INTO private_banking_sessions (owner_id, session_id, expires_at)
     SELECT ?, ?, min(ends_at, ? + 28800)
     FROM private_banking_access
     WHERE id=1 AND enabled=1 AND ends_at>unixepoch()
       AND ? BETWEEN unixepoch()-300 AND unixepoch()
     ON CONFLICT(owner_id,session_id)
     DO UPDATE SET expires_at=MAX(private_banking_sessions.expires_at,excluded.expires_at)
     WHERE private_banking_sessions.revoked_at IS NULL`
  ).bind(env.BANKING_OWNER_ID, sessionId, totpAt, totpAt).run();
  return result.meta?.changes === 1;
}

export async function revokeBankingSession(env, sessionId) {
  await env.DB.prepare(
    `INSERT INTO private_banking_sessions (owner_id, session_id, expires_at, revoked_at)
     VALUES (?, ?, 0, unixepoch()) ON CONFLICT(owner_id, session_id)
     DO UPDATE SET revoked_at = COALESCE(private_banking_sessions.revoked_at, excluded.revoked_at)`
  ).bind(env.BANKING_OWNER_ID, sessionId).run();
}
