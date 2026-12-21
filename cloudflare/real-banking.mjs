import {offeredGrant} from './controlled-sync.mjs';
import {suspended} from './terminal-sync.mjs';
import {normalizeLiveBalances} from "./bank-balance-snapshots.mjs";

export async function hasBankingDatabase(env) {
  try {
    return !!(await env.DB?.prepare("SELECT id FROM real_banking_settings WHERE id = 1").first());
  } catch {
    return false;
  }
}

export async function bankingEnabled(env) {
  if (!env.REAL_BANKING) return env.PLAID_ENV === "sandbox";
  if (env.PLAID_ENV !== "production" || env.ENABLE_PRODUCTION_BANKING !== "true" ||
      !env.DB || !env.STAGING_TEST_USER_ID || !env.SUPABASE_URL ||
      !env.PLAID_CLIENT_ID || !env.PLAID_SECRET || !env.TOKEN_ENCRYPTION_KEY) return false;
  if (!(await env.BANKING_ACCESS.bankingAccessState(env))?.access_open) return false;
  try {
    const frontend = new URL(env.BANKING_FRONTEND_ORIGIN);
    const redirect = new URL(env.PLAID_REDIRECT_URI);
    const webhook = new URL(env.PLAID_WEBHOOK_URL);
    if (frontend.protocol !== "https:" || frontend.origin !== env.BANKING_FRONTEND_ORIGIN ||
        frontend.hostname === "flowpay-6aay.onrender.com" ||
        redirect.href !== frontend.origin + "/private-banking" ||
        webhook.href !== webhook.origin + "/plaid-webhook" || webhook.protocol !== "https:") return false;
    return hasBankingDatabase(env);
  } catch {
    return false;
  }
}

export async function reserveAction(env, key, action, seconds) {
  const reservation = await env.DB.prepare(
    `INSERT INTO real_banking_cooldowns (resource, action, expires_at)
     VALUES (?, ?, unixepoch() + ?) ON CONFLICT(resource, action) DO UPDATE
     SET expires_at = excluded.expires_at WHERE expires_at <= unixepoch()
     RETURNING resource`
  ).bind(key, action, seconds).first();
  return !!reservation;
}

function configuredLimit(value, fallback) {
  if (value === undefined) return fallback;
  return /^\d{1,6}$/.test(value) ? Number(value) : 0;
}

export async function handleBankingAdmin({
  env, path, request, allowed, send, user, readJson, productionEnabled,
  getConnection, hasBankConsent, decryptToken, plaid
}) {
  if (!["/banking-usage", "/paid-requests", "/live-balance"].includes(path)) return;
  const limits = {
    item: configuredLimit(env.LIVE_BALANCE_ITEM_MONTHLY_LIMIT, 2),
    global: configuredLimit(env.LIVE_BALANCE_GLOBAL_MONTHLY_LIMIT, 5),
    cooldown_seconds: configuredLimit(env.LIVE_BALANCE_COOLDOWN_SECONDS, 3600)
  };
  const configured = env.connectionManagement !== false && productionEnabled && env.ENABLE_LIVE_BALANCE === "true" &&
    limits.item > 0 && limits.global > 0 && limits.cooldown_seconds > 0;
  if (path === "/banking-usage" && request.method === "GET") {
    const [items, usage, settings, webhook] = await env.DB.batch([
      env.DB.prepare(`SELECT c.id, c.institution_name, c.institution_id IS NOT NULL AS verified_institution,
        c.last_synced_at, j.last_error_code,
        j.generation > j.processed_generation AS sync_pending,
        (SELECT COUNT(*) FROM real_live_balance_requests r WHERE r.item_id=c.item_id
          AND r.month=strftime('%Y-%m','now')) AS live_requests
        FROM bank_connections c LEFT JOIN plaid_sync_jobs j ON j.connection_id=c.id WHERE c.user_id=?`).bind(user.id),
      env.DB.prepare("SELECT COUNT(*) AS count FROM real_live_balance_requests WHERE month=strftime('%Y-%m','now')"),
      env.DB.prepare("SELECT paid_enabled FROM real_banking_settings WHERE id=1"),
      env.DB.prepare("SELECT webhook_code, received_at FROM plaid_webhook_receipts ORDER BY received_at DESC LIMIT 1")
    ]);
    const count = usage.results[0].count;
    const grant = await offeredGrant(env,user.id);
    return send({items: items.results.map(item => ({...item,
      ...(grant?.id === item.id ? {restore_grant:grant.resource} : {}), sync_suspended:suspended(item.last_error_code),
      sync_pending:suspended(item.last_error_code) ? 0 : item.sync_pending})), limits, banking_enabled: productionEnabled, connection_management:env.connectionManagement !== false, live_configured: configured,
      live_enabled: configured && !!settings.results[0].paid_enabled,
      live_requests: count, estimated_balance_cents: count * 10,
      estimated_active_transactions_cents: items.results.length * 30,
      last_webhook: webhook.results[0] || null});
  }
  if (request.method !== "POST") return send({error: "Method not allowed"}, 405);
  if (!allowed) return send({error: "Origin not allowed"}, 403);
  const body = await readJson(request);
  if (path === "/paid-requests") {
    if (typeof body?.enabled !== "boolean") return send({error: "Choose enabled or disabled"}, 400);
    if (body.enabled && !configured) return send({error: "Live requests are disabled in configuration"}, 403);
    await env.DB.prepare("UPDATE real_banking_settings SET paid_enabled=? WHERE id=1")
      .bind(Number(body.enabled)).run();
    return send({success: true});
  }
  if (!configured) return send({error: "Live requests are disabled in configuration"}, 403);
  if (typeof body?.connection_id !== "string" || body.confirmed !== true) {
    return send({error: "Confirm this live balance request"}, 400);
  }
  const connection = await getConnection(env, user.id, body.connection_id);
  if (!connection) return send({error: "Connection not found"}, 404);
  if (!(await hasBankConsent(env, user.id, connection.id))) {
    return send({error: "Bank connection consent required"}, 403);
  }
  if (suspended(connection.sync_error)) return send({error:"Connection unavailable",code:connection.sync_error},409);
  const accessToken = await decryptToken(connection, env);
  // Reserve before the outbound call. Ambiguous failures still consume budget.
  const reservation = await env.DB.prepare(
    `INSERT INTO real_live_balance_requests (id,item_id,month,requested_at)
     SELECT ?,c.item_id,strftime('%Y-%m','now'),unixepoch() FROM bank_connections c
     WHERE c.id=? AND c.user_id=?
       AND (SELECT paid_enabled FROM real_banking_settings WHERE id=1)=1
       AND EXISTS (SELECT 1 FROM user_consents u WHERE u.user_id=c.user_id
         AND u.consent_type='bank_connection' AND u.withdrawn_at IS NULL
         AND (u.connection_id IS NULL OR u.connection_id=c.id))
       AND (SELECT COUNT(*) FROM real_live_balance_requests WHERE month=strftime('%Y-%m','now')) < ?
       AND (SELECT COUNT(*) FROM real_live_balance_requests r WHERE r.item_id=c.item_id
         AND r.month=strftime('%Y-%m','now')) < ?
       AND NOT EXISTS (SELECT 1 FROM real_live_balance_requests r WHERE r.item_id=c.item_id
         AND r.requested_at > unixepoch()-?)
     RETURNING id`
  ).bind(crypto.randomUUID(), connection.id, user.id, limits.global, limits.item, limits.cooldown_seconds).first();
  if (!reservation) return send({error: "Live requests are disabled, cooling down, or at the monthly limit"}, 429);
  const result = await plaid(env, "/accounts/balance/get", {access_token: accessToken});
  const balances = normalizeLiveBalances(result.accounts);
  const retrievedAt = new Date().toISOString();
  const saved = await env.DB.prepare(`INSERT INTO real_live_balance_snapshots (connection_id, request_id, balances_json, retrieved_at)
    SELECT id, ?, ?, ? FROM bank_connections WHERE id=? AND user_id=? RETURNING request_id`)
    .bind(reservation.id, JSON.stringify(balances), retrievedAt, connection.id, user.id).first();
  if (!saved) return send({error: "Bank connection no longer exists"}, 409);
  return send({balances, retrieved_at: retrievedAt});
}
