import {claimGrant} from './controlled-sync.mjs';
import {eligible, suspended, terminalEvent} from './terminal-sync.mjs';
import {workspacePage} from './local-record-storage/workspace-page.mjs';
import {attachmentStorage} from './local-record-storage/attachments.mjs';
import {writeStatementImport} from './local-record-storage/statement-import.mjs';
import {readCoreWorkspace,writeCoreWorkspace} from './local-record-storage/core-workspace.mjs';
import {applyCorrection,financeActive,readFinancePage,readHistory} from './local-record-storage/finance.mjs';
import {attachStoredBalances} from "./bank-balance-snapshots.mjs";

const PLAID_URL = "https://sandbox.plaid.com";
const FLOWPAY_ORIGIN = "https://flowpay-6aay.onrender.com";
const financialRoutes = new Set([
  'GET /banking-session', 'POST /banking-session/approve', 'POST /banking-session',
  'GET /me', 'GET /bank-accounts', 'GET /bank-transactions', 'GET /banking-usage',
  'GET /consent', 'GET /user-data', 'PUT /user-data', 'GET /finance-records',
  'POST /finance-records', 'GET /finance-history', 'POST /plaid-webhook'
]);
async function bankingEnabled(env) {
  if (env.financialOnly && !env.maintenanceReceipt && !env.controlledRequest) return false;
  return env.REAL_BANKING ? env.BANKING_POLICY.bankingEnabled(env) : env.PLAID_ENV === "sandbox";
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();
function json(data, status = 200, cors = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...cors
    }
  });
}
function b64decode(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const decoded=atob(padded);
  const bytes=new Uint8Array(decoded.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=decoded.charCodeAt(i);
  return bytes;
}
function hexBytes(bytes) {
  if (bytes.toHex) return bytes.toHex();
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
function b64encode(bytes) {
  let result = "";
  for (const b of bytes) result += String.fromCharCode(b);
  return btoa(result);
}
function parseJwtPart(value) {
  return JSON.parse(decoder.decode(b64decode(value)));
}
// A refreshed JWKS creates new objects, so imported keys never outlive
// the issuer and expiry checks on the active key set.
const importedKeys = new WeakMap();
let jwksCache = null;
let jwksExpiry = 0;
let jwksIssuer;
const plaidVerificationKeys = new Map();
async function authenticate(request, env, enrolling = false) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) throw Error("Missing token");
  const parts = auth.slice(7).trim().split(".");
  if (parts.length !== 3) throw Error("Invalid JWT");
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = parseJwtPart(headerPart);
  const claims = parseJwtPart(payloadPart);
  const base = (env.SUPABASE_URL || "").replace(/\/$/, "");
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)) {
    throw Error("Invalid Supabase URL");
  }
  const issuer = `${base}/auth/v1`;
  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    !["RS256", "ES256"].includes(header.alg) ||
    typeof header.kid !== "string" ||
    claims.iss !== issuer ||
    !audiences.includes("authenticated") ||
    claims.role !== "authenticated" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(claims.sub || "") ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp <= now ||
    (typeof claims.nbf === "number" && claims.nbf > now) ||
    (typeof claims.iat === "number" && claims.iat > now + 60)
  ) {
    throw Error("Invalid claims");
  }
  async function refreshKeys() {
    const response = await fetch(`${issuer}/.well-known/jwks.json`);
    if (!response.ok) throw Error("JWKS unavailable");
    const data = await response.json();
    if (!Array.isArray(data.keys)) throw Error("Invalid JWKS");
    jwksCache = data.keys;
    jwksIssuer = issuer;
    jwksExpiry = Date.now() + 300000;
  }
  if (!jwksCache || jwksIssuer !== issuer || Date.now() >= jwksExpiry) {
    await refreshKeys();
  }
  const matches = key =>
    key.kid === header.kid &&
    key.alg === header.alg &&
    key.use !== "enc" &&
    (header.alg === "ES256"
      ? key.kty === "EC" && key.crv === "P-256"
      : key.kty === "RSA");
  let jwk = jwksCache.find(matches);
  if (!jwk) {
    await refreshKeys();
    jwk = jwksCache.find(matches);
  }
  if (!jwk) throw Error("Signing key not found");
  const algorithm = header.alg === "ES256"
    ? { name: "ECDSA", namedCurve: "P-256" }
    : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  let key = importedKeys.get(jwk);
  if (!key) {
    key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
    importedKeys.set(jwk,key);
  }
  const valid = await crypto.subtle.verify(
    header.alg === "ES256"
      ? { name: "ECDSA", hash: "SHA-256" }
      : { name: "RSASSA-PKCS1-v1_5" },
    key,
    b64decode(signaturePart),
    encoder.encode(`${headerPart}.${payloadPart}`)
  );
  if (!valid) throw Error("Invalid signature");
  const sessionId = env.REAL_BANKING ? env.BANKING_ACCESS.verifyBankingClaims(claims, now, enrolling) : null;
  // Opt-in staging gate. Do not enable until existing users can enroll and
  // recover MFA; a JWT without verified AAL2 must not access financial data.
  if (!env.REAL_BANKING && env.REQUIRE_AAL2 === "true" && claims.aal !== "aal2") {
    throw Error("MFA verification required");
  }
  return {
    id: claims.sub,
    email: claims.email || null,
    sessionId,
    totpAt: env.REAL_BANKING && !enrolling ? env.BANKING_ACCESS.recentTotpTimestamp(claims, now) : null
  };
}
function getKeyBytes(value) {
  if (!value) throw Error("Encryption key missing");
  const key = value.trim();
  if (/^[0-9a-f]{64}$/i.test(key)) {
    return Uint8Array.from(key.match(/../g), x => parseInt(x, 16));
  }
  const bytes = b64decode(key);
  if (bytes.length !== 32) throw Error("Encryption key must be 32 bytes");
  return bytes;
}
async function encryptionKey(env) {
  return crypto.subtle.importKey(
    "raw",
    getKeyBytes(env.TOKEN_ENCRYPTION_KEY),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"]
  );
}
async function encryptToken(token, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(env);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(token)
  );
  return {
    encrypted: b64encode(new Uint8Array(encrypted)),
    iv: b64encode(iv)
  };
}
async function decryptToken(row, env) {
  const key = await encryptionKey(env);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64decode(row.token_iv) },
    key,
    b64decode(row.encrypted_access_token)
  );
  return decoder.decode(decrypted);
}
const restrictedRoutes = new Set(['/link-token','/exchange-token','/reconnect-complete',
  '/consent/withdraw','/my-data','/live-balance','/paid-requests','/test-plaid',
  '/diagnostics/item-webhook','/diagnostics/fire-webhook']);
const syncEndpoints = new Set(['/transactions/sync','/accounts/get','/webhook_verification_key/get']);

async function plaid(env, endpoint, body = {}) {
  if (env.connectionManagement === false && !syncEndpoints.has(endpoint))
    throw Error("Provider operation disabled");
  if (env.financialOnly && env.controlledRequest) {
    const grant = env.claimedGrant;
    if (!grant || endpoint !== grant.next || grant.expires_at <= Date.now()/1000)
      throw Error("Controlled request unavailable");
    grant.next = endpoint === '/transactions/sync' ? '/accounts/get' : null;
  } else if (env.financialOnly && (!env.maintenanceReceipt || endpoint !== '/webhook_verification_key/get'))
    throw Error('External banking paused');
  if (env.REAL_BANKING && !(await bankingEnabled(env))) throw Error("Production banking disabled");
  if (env.bankingSession &&
      !(await env.BANKING_ACCESS.bankingAccessState(env, env.bankingSession))?.session_approved) {
    throw Error("Banking session unavailable");
  }
  if (!env.PLAID_CLIENT_ID || !env.PLAID_SECRET) {
    throw Error("Plaid credentials missing");
  }
  const origin = env.REAL_BANKING ? "https://production.plaid.com" : PLAID_URL;
  if (env.claimedGrant && env.claimedGrant.expires_at <= Date.now()/1000)
    throw Error("Controlled authorization expired");
  const response = await fetch(`${origin}${endpoint}`, {
    method: "POST",
    redirect: env.REAL_BANKING ? "manual" : "error",
    signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: env.PLAID_CLIENT_ID,
      secret: env.PLAID_SECRET,
      ...body
    })
  });
  if (env.REAL_BANKING && response.status >= 300 && response.status < 400) {
    throw Error("Plaid redirect rejected");
  }
  const result = await response.json().catch(error => {
    if (response.ok) throw error;
    return {};
  });
  if (!response.ok) {
    const error = Error("Plaid request failed");
    error.code = result?.error_code || "PLAID_ERROR";
    const hint = response.headers?.get("Retry-After");
    if (hint) {
      const seconds = /^\d+$/.test(hint) ? Number(hint) : Math.ceil((Date.parse(hint) - Date.now()) / 1000);
      if (Number.isSafeInteger(seconds) && seconds > 0) error.retryAfter = seconds;
    }
    throw error;
  }
  return result;
}
// Never send Link tokens to an unintended OAuth or webhook destination.
function configuredPlaidUrl(value, expectedOrigin, path = null) {
  if (value == null || value === "") return undefined;
  if (typeof value !== "string" || value.length > 2048) throw Error("Invalid Plaid URL configuration");
  let parsed;
  try { parsed = new URL(value); } catch { throw Error("Invalid Plaid URL configuration"); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
      parsed.hash || parsed.search || parsed.origin !== expectedOrigin ||
      (path !== null && parsed.pathname !== path)) {
    throw Error("Invalid Plaid URL configuration");
  }
  return parsed.href;
}
// Validate envelope shape without rejecting newly introduced Plaid event codes.
// Verified events are acknowledged after recording a privacy-safe delivery receipt.
export function validPlaidWebhookEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) return false;
  return typeof event.webhook_type === "string" &&
    /^[A-Z_]{2,64}$/.test(event.webhook_type) &&
    typeof event.webhook_code === "string" &&
    /^[A-Z_]{2,128}$/.test(event.webhook_code) &&
    typeof event.item_id === "string" &&
    /^[a-zA-Z0-9_-]{1,256}$/.test(event.item_id);
}
// Public Plaid webhook receiver. Never accept unverified events or mutate bank data.
async function verifyPlaidWebhook(request, env) {
  const signature = request.headers.get("Plaid-Verification");
  if (!signature || signature.length > 4096) return null;
  const parts = signature.split(".");
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = parseJwtPart(parts[0]);
    claims = parseJwtPart(parts[1]);
  } catch { return null; }
  if (header.alg !== "ES256" || typeof header.kid !== "string" ||
      !/^[a-zA-Z0-9-]{1,100}$/.test(header.kid)) return null;
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(claims.iat) || claims.iat > now + 30 ||
      now - claims.iat > 300 ||
      typeof claims.request_body_sha256 !== "string" ||
      !/^[0-9a-f]{64}$/i.test(claims.request_body_sha256)) return null;
  let body;
  try { body = await readBody(request, 65536); }
  catch { return null; }
  const cacheId = `${env.PLAID_ENV}:${env.PLAID_CLIENT_ID}:${header.kid}`;
  let cached = env.REAL_BANKING ? plaidVerificationKeys.get(cacheId) : null;
  if (!cached || cached.expires <= now) {
    const response = await plaid(env, "/webhook_verification_key/get", { key_id: header.kid });
    const jwk = response.key;
    if (!jwk || jwk.kid !== header.kid || jwk.kty !== "EC" || jwk.crv !== "P-256" ||
        jwk.alg !== "ES256" || (jwk.expired_at != null && jwk.expired_at <= now)) return null;
    const key = await crypto.subtle.importKey("jwk", jwk,
      { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    cached = {key, expires: Math.min(now + 300, jwk.expired_at ?? Infinity)};
    if (env.REAL_BANKING) {
      if (plaidVerificationKeys.size >= 32) plaidVerificationKeys.delete(plaidVerificationKeys.keys().next().value);
      plaidVerificationKeys.set(cacheId, cached);
    }
  }
  const verified = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" }, cached.key,
    b64decode(parts[2]), encoder.encode(parts[0] + "." + parts[1]));
  if (!verified) return null;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  const hex = hexBytes(digest);
  // Fixed-length comparison to avoid short-circuiting on the first mismatch.
  const expected = claims.request_body_sha256.toLowerCase();
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= hex.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  try { return JSON.parse(decoder.decode(body)); } catch { return null; }
}
// Fingerprint the verified delivery token, rather than the body alone. Separate
// updates can contain identical bodies and must still receive separate receipts.
export async function recordWebhookReceipt(env, event, verificationToken) {
  if (!env.STAGING_TEST_USER_ID) throw Error("Staging user not configured");
  const connections = await env.DB.prepare(
    "SELECT id, user_id FROM bank_connections WHERE item_id = ?"
  ).bind(event.item_id).all();
  const owners = connections.results || [];
  if (owners.length !== 1 || owners[0].user_id !== env.STAGING_TEST_USER_ID) {
    if (env.maintenanceReceipt) throw Error("Unowned event");
    return;
  }
  const connection = owners[0];
  if (!(await hasBankConsent(env, connection.user_id, connection.id))) {
    if (env.maintenanceReceipt) throw Error("Missing consent");
    return;
  }
  const digest = new Uint8Array(await crypto.subtle.digest(
    "SHA-256", encoder.encode(verificationToken)
  ));
  const receiptId = hexBytes(digest);
  if (env.maintenanceReceipt)
    return env.maintenanceReceipt(env,connection,event,receiptId);
  return applyVerifiedReceipt(env,connection,event,receiptId);
}

export async function applyVerifiedReceipt(env,connection,event,receiptId,maintenance=false) {
  // Keep receipts through reconciliation. Recheck eligibility inside the same
  // transaction as the insert so a stale replay cannot enqueue a foreign job.
  const consentEligible = `EXISTS(SELECT 1 FROM bank_connections b JOIN user_consents c
    ON c.user_id=b.user_id WHERE b.id=? AND b.user_id=? AND c.consent_type='bank_connection'
    AND c.withdrawn_at IS NULL AND (c.connection_id IS NULL OR c.connection_id=b.id))`;
  const owner = [connection.id,env.STAGING_TEST_USER_ID];
  const statements = maintenance ? [
    env.DB.prepare(`SELECT ${consentEligible} AS ok`).bind(...owner),
    env.DB.prepare(`INSERT INTO plaid_webhook_receipts (id,webhook_type,webhook_code)
      SELECT ?,?,? WHERE ${consentEligible} ON CONFLICT(id) DO NOTHING`)
      .bind(receiptId,event.webhook_type,event.webhook_code,...owner)
  ] : [
    env.DB.prepare("DELETE FROM plaid_webhook_receipts WHERE received_at < datetime('now', '-7 days')"),
    env.DB.prepare(`INSERT INTO plaid_webhook_receipts (id, webhook_type, webhook_code)
       VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING`).bind(receiptId,event.webhook_type,event.webhook_code)
  ];
  const terminal = terminalEvent(event);
  if (terminal) {
    statements.push(env.DB.prepare(
      `INSERT INTO plaid_sync_jobs (connection_id,generation,last_error_code)
       SELECT ?,1,? WHERE changes() = 1
       ON CONFLICT(connection_id) DO UPDATE SET last_error_code=excluded.last_error_code,
         next_attempt_at=0, lease_token='', lease_until=0 WHERE ${eligible}`
    ).bind(connection.id,terminal));
  } else if (event.webhook_type === "TRANSACTIONS" && event.webhook_code === "SYNC_UPDATES_AVAILABLE") {
    // changes() refers to the preceding receipt insert in the same D1 transaction.
    // A redelivery does not enqueue again. Generations preserve events arriving
    // while an earlier sync is running.
    statements.push(env.DB.prepare(
      `INSERT INTO plaid_sync_jobs (connection_id, generation)
       SELECT ?, 1 WHERE changes() = 1
       ON CONFLICT(connection_id) DO UPDATE SET generation = generation + 1 WHERE ${eligible}`
    ).bind(connection.id));
  } else if (event.webhook_type === "ITEM" && (
    event.webhook_code === "ERROR" && event.error?.error_code === "ITEM_LOGIN_REQUIRED" ||
    env.REAL_BANKING && ["PENDING_DISCONNECT","PENDING_EXPIRATION"].includes(event.webhook_code)
  )) {
    statements.push(env.DB.prepare(
      `INSERT INTO plaid_sync_jobs (connection_id, generation, last_error_code)
       SELECT ?, 1, 'ITEM_LOGIN_REQUIRED' WHERE changes() = 1
       ON CONFLICT(connection_id) DO UPDATE SET generation = generation + 1,
         last_error_code = 'ITEM_LOGIN_REQUIRED', next_attempt_at = 0 WHERE ${eligible}`
    ).bind(connection.id));
  } else if (event.webhook_type === "ITEM" && event.webhook_code === "LOGIN_REPAIRED") {
    statements.push(env.DB.prepare(
      `INSERT INTO plaid_sync_jobs (connection_id, generation)
       SELECT ?, 1 WHERE changes() = 1
       ON CONFLICT(connection_id) DO UPDATE SET generation = generation + 1,
         last_error_code = NULL, attempts = 0, next_attempt_at = 0,
         lease_token = '', lease_until = 0 WHERE last_error_code = 'ITEM_LOGIN_REQUIRED'`
    ).bind(connection.id));
  }
  const result = await env.DB.batch(statements);
  if (maintenance && (!result[0].results?.[0]?.ok || result.some(r=>r.success===false)))
    throw Error("Receipt reconciliation failed");
}
async function ensureUser(env, userId) {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO users (id) VALUES (?)"
  ).bind(userId).run();
}
async function getConnection(env, userId, id) {
  return env.DB.prepare(
    `SELECT c.*, (SELECT last_error_code FROM plaid_sync_jobs WHERE connection_id=c.id) AS sync_error FROM bank_connections c WHERE c.id = ? AND c.user_id = ?`
  ).bind(id, userId).first();
}
async function audit(env, userId, action, type, resourceId) {
  await env.DB.prepare(
    `INSERT INTO security_audit_log
     (id, user_id, action, resource_type, resource_id)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(
    crypto.randomUUID(),
    userId,
    action,
    type,
    resourceId || null
  ).run();
}
async function hasBankConsent(env, userId, connectionId = null) {
  const row = await env.DB.prepare(
    `SELECT id FROM user_consents
     WHERE user_id = ?
       AND consent_type = 'bank_connection'
       AND withdrawn_at IS NULL
       AND (connection_id IS NULL OR connection_id = ?)
     ORDER BY granted_at DESC
     LIMIT 1`
  ).bind(userId, connectionId).first();
  return !!row;
}
async function saveAccounts(env, connectionId, accounts, prepareOnly = false) {
  if (!Array.isArray(accounts)) throw Error("Invalid Plaid accounts response");
  const ids = new Set();
  for (const account of accounts) {
    if (!account || typeof account.account_id !== "string" || !account.account_id ||
        ids.has(account.account_id)) throw Error("Invalid or duplicate Plaid account ID");
    ids.add(account.account_id);
    const existing = await env.DB.prepare(
      "SELECT connection_id FROM bank_accounts WHERE id = ?"
    ).bind(account.account_id).first();
    if (existing && existing.connection_id !== connectionId) {
      throw Error("Plaid account ownership conflict");
    }
  }
  const statements = accounts.map(a =>
    env.DB.prepare(
      `INSERT INTO bank_accounts
       (id, connection_id, name, mask, type, subtype,
        current_balance, available_balance, balance_updated_at${env.REAL_BANKING ? ", currency" : ""})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP${env.REAL_BANKING ? ", ?" : ""})
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         mask = excluded.mask,
         type = excluded.type,
         subtype = excluded.subtype,
         current_balance = excluded.current_balance,
         available_balance = excluded.available_balance,
         balance_updated_at = CURRENT_TIMESTAMP
         ${env.REAL_BANKING ? ", currency = excluded.currency" : ""}
       WHERE bank_accounts.connection_id = excluded.connection_id`
    ).bind(
      a.account_id,
      connectionId,
      a.name || "Account",
      a.mask || null,
      a.type || null,
      a.subtype || null,
      a.balances?.current ?? null,
      a.balances?.available ?? null,
      ...(env.REAL_BANKING ? [a.balances?.iso_currency_code ?? null] : [])
    )
  );
  if (!prepareOnly && statements.length) await env.DB.batch(statements);
  return statements;
}
function validPlaidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;
}
function transactionCategory(tx) {
  return tx.personal_finance_category?.primary || tx.category?.[0] || null;
}
function transactionStatement(env, tx) {
  return env.DB.prepare(
    `INSERT INTO bank_transactions
     (id, account_id, amount, transaction_date,
      merchant_name, description, pending, category)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       account_id = excluded.account_id,
       amount = excluded.amount,
       transaction_date = excluded.transaction_date,
       merchant_name = excluded.merchant_name,
       description = excluded.description,
       pending = excluded.pending,
       category = excluded.category
     WHERE bank_transactions.account_id = excluded.account_id`
  ).bind(
    tx.transaction_id,
    tx.account_id,
    tx.amount,
    tx.date,
    tx.merchant_name || null,
    tx.name || null,
    tx.pending ? 1 : 0,
    transactionCategory(tx)
  );
}
function productionTransactionWrites(env, changes, removals, connectionId) {
  const statements = [];
  for (let start = 0; start < changes.length; start += 60) {
    const rows = changes.slice(start, start + 60).map(tx => [
      tx.transaction_id, tx.account_id, tx.amount, tx.date, tx.merchant_name || null,
      tx.name || null, Number(!!tx.pending), transactionCategory(tx),
      tx.pending_transaction_id ?? null, tx.iso_currency_code ?? null
    ]);
    statements.push(env.DB.prepare(
      `INSERT INTO bank_transactions (id,account_id,amount,transaction_date,merchant_name,
         description,pending,category,pending_transaction_id,currency)
       SELECT value->>0,value->>1,value->>2,value->>3,value->>4,
              value->>5,value->>6,value->>7,value->>8,value->>9
       FROM json_each(?) WHERE 1
       ON CONFLICT(id) DO UPDATE SET amount=excluded.amount, transaction_date=excluded.transaction_date,
         merchant_name=excluded.merchant_name, description=excluded.description, pending=excluded.pending,
         category=excluded.category, pending_transaction_id=excluded.pending_transaction_id,currency=excluded.currency
       WHERE bank_transactions.account_id=excluded.account_id`
    ).bind(JSON.stringify(rows)));
  }
  const removalOffset = statements.length;
  for (let start = 0; start < removals.length; start += 100) {
    const ids = removals.slice(start, start + 100).map(tx => tx.transaction_id);
    statements.push(env.DB.prepare(
      `DELETE FROM bank_transactions WHERE id IN (SELECT value FROM json_each(?))
       AND account_id IN (SELECT id FROM bank_accounts WHERE connection_id=?)`
    ).bind(JSON.stringify(ids), connectionId));
  }
  return {statements, removalOffset, removalCount: statements.length - removalOffset};
}
// Both manual refresh and webhook processing use the same per-connection lease.
async function runConnectionSync(env, userId, connectionId, send = json) {
  if (!env.financialOnly) await env.DB.prepare(
    "INSERT INTO plaid_sync_jobs (connection_id) VALUES (?) ON CONFLICT(connection_id) DO NOTHING"
  ).bind(connectionId).run();
  const leaseToken = crypto.randomUUID();
  const job = await env.DB.prepare(
    `UPDATE plaid_sync_jobs SET lease_token = ?, lease_until = unixepoch() + 300
     WHERE connection_id = ? AND lease_until <= unixepoch() AND next_attempt_at <= unixepoch() AND ${eligible}
       ${env.financialOnly ? "AND COALESCE(last_error_code,'') IN ('','SYNC_UNAVAILABLE') AND 'spent:'||connection_id||':'||generation||':'||processed_generation=? AND NOT EXISTS(SELECT 1 FROM plaid_sync_jobs WHERE lease_until>unixepoch())" : ""}
     RETURNING *`
  ).bind(leaseToken, connectionId, ...(env.financialOnly ? [env.claimedGrant.action] : [])).first();
  if (!job) {
    const connection = await getConnection(env,userId,connectionId);
    if (connection && suspended(connection.sync_error)) return send({error:"Connection unavailable",code:connection.sync_error},409);
    const retry = await env.DB.prepare("SELECT next_attempt_at FROM plaid_sync_jobs WHERE connection_id=? AND next_attempt_at>unixepoch()").bind(connectionId).first();
    if (retry) return send({error:"Sync retry scheduled",code:"SYNC_BACKOFF"},429);
    return send({error: "Transaction sync already running"}, 409);
  }
  let response;
  try {
    const connection = await getConnection(env, userId, connectionId);
    if (!connection || userId !== env.STAGING_TEST_USER_ID ||
        !(await hasBankConsent(env, userId, connectionId))) {
      if (env.financialOnly) return send({error:"Bank connection consent required"},403);
      // Cancel pending work for a disconnected or withdrawn-consent Item.
      await env.DB.prepare(
        `DELETE FROM plaid_sync_jobs WHERE connection_id = ? AND lease_token = ? AND ${eligible}`
      ).bind(connectionId, leaseToken).run();
      return send({error: "Bank connection consent required"}, 403);
    }
    if (job.last_error_code === "ITEM_LOGIN_REQUIRED") {
      return send({error: "Bank sign-in required", code: "ITEM_LOGIN_REQUIRED"}, 409);
    }
    response = await syncConnection(env, {id: userId}, connection, leaseToken);
    if (response.ok) {
      await env.DB.prepare(
        `UPDATE plaid_sync_jobs SET processed_generation = ?, attempts = 0,
         next_attempt_at = 0,
         last_error_code = CASE WHEN generation = ? THEN NULL ELSE last_error_code END
         WHERE connection_id = ? AND lease_token = ? AND lease_until > unixepoch() AND ${eligible}`
      ).bind(job.generation, job.generation, connectionId, leaseToken).run();
    } else {
      await deferSyncJob(env, connectionId, leaseToken, job.attempts);
    }
  } catch (error) {
    const needsReconnect = error?.code === "ITEM_LOGIN_REQUIRED";
    await deferSyncJob(env, connectionId, leaseToken, job.attempts,
      needsReconnect || suspended(error?.code) ? error.code : "SYNC_UNAVAILABLE", error?.retryAfter);
    response = suspended(error?.code) ? json({error:"Connection unavailable",code:error.code},409) : json(needsReconnect
      ? {error: "Bank sign-in required", code: "ITEM_LOGIN_REQUIRED"}
      : {error: "Transaction sync temporarily unavailable"}, needsReconnect ? 409 : 503);
  } finally {
    await env.DB.prepare(
      `UPDATE plaid_sync_jobs SET lease_token = '', lease_until = 0
       WHERE connection_id = ? AND lease_token = ?`
    ).bind(connectionId, leaseToken).run();
  }
  return send(await response.json(), response.status);
}
async function deferSyncJob(env, connectionId, leaseToken, attempts, code = "SYNC_UNAVAILABLE", retryAfter = 0) {
  if (suspended(code)) {
    await env.DB.prepare(`UPDATE plaid_sync_jobs SET attempts=attempts+1, last_error_code=?,
      next_attempt_at=0, lease_token='', lease_until=0
      WHERE connection_id=? AND lease_token=? AND lease_until>unixepoch() AND ${eligible}`)
      .bind(code,connectionId,leaseToken).run();
    return;
  }
  const delay = Math.max(retryAfter, Math.min(3600, 30 * 2 ** Math.min(attempts, 7)));
  await env.DB.prepare(
    `UPDATE plaid_sync_jobs SET attempts = attempts + 1,
     generation = MAX(generation, processed_generation + 1),
     next_attempt_at = CASE WHEN last_error_code = 'ITEM_LOGIN_REQUIRED' OR ? = 'ITEM_LOGIN_REQUIRED'
       THEN 0 ELSE unixepoch() + ? END,
     last_error_code = CASE WHEN last_error_code = 'ITEM_LOGIN_REQUIRED' THEN last_error_code ELSE ? END
     WHERE connection_id = ? AND lease_token = ? AND lease_until > unixepoch() AND ${eligible}`
  ).bind(code, delay, code, connectionId, leaseToken).run();
}
export async function processSyncJobs(env) {
  if (env.financialOnly) return;
  if (!(await bankingEnabled(env)) || !env.STAGING_TEST_USER_ID) return;
  const jobs = await env.DB.prepare(
    `SELECT j.connection_id FROM plaid_sync_jobs j
     JOIN bank_connections c ON c.id = j.connection_id
     WHERE j.generation > j.processed_generation AND j.next_attempt_at <= unixepoch()
       AND j.lease_until <= unixepoch() AND c.user_id = ?
       AND ${eligible} AND COALESCE(j.last_error_code,'') <> 'ITEM_LOGIN_REQUIRED'
     ORDER BY j.next_attempt_at, j.connection_id LIMIT 5`
  ).bind(env.STAGING_TEST_USER_ID).all();
  for (const job of jobs.results || []) {
    const response = await runConnectionSync(env, env.STAGING_TEST_USER_ID, job.connection_id);
    if (!response.ok) console.error("FlowPay background sync deferred");
  }
}
async function syncConnection(env, user, connection, leaseToken) {
  const ownsLease = () => env.DB.prepare(`SELECT 1 FROM plaid_sync_jobs WHERE connection_id=?
    AND lease_token=? AND lease_until>unixepoch() AND ${eligible}
    AND COALESCE(last_error_code,'') <> 'ITEM_LOGIN_REQUIRED'`).bind(connection.id,leaseToken).first();
  const send = json;
  const token = await decryptToken(connection, env);
  const initialCursor = connection.sync_cursor || "";
  let cursor = initialCursor;
  let hasMore = true;
  let pages = 0;
  let added = 0;
  let modified = 0;
  let removed = 0;
  let additions = [];
  let modifications = [];
  let removals = [];
  let paginationRestarts = 0;
  let seenCursors = new Set([initialCursor]);
  while (hasMore) {
    if (env.financialOnly && env.claimedGrant?.next !== '/transactions/sync')
      return send({error:"Controlled page limit reached. Review before retrying."},409);
    if (++pages > 100) {
      return send({
        error: "Too many sync pages; no changes saved"
      }, 503);
    }
    let page;
    try {
      if (!await ownsLease())
        return json({error:"Sync interrupted"},409);
      page = await plaid(env, "/transactions/sync", {
        access_token: token,
        cursor,
        count: 100
      });
    } catch (error) {
      // Plaid requires a full restart from the last committed cursor
      // when transactions mutate during pagination.
      if (error.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" &&
          paginationRestarts < 2) {
        paginationRestarts++;
        cursor = initialCursor;
        hasMore = true;
        pages = 0;
        additions = [];
        modifications = [];
        removals = [];
        seenCursors = new Set([initialCursor]);
        continue;
      }
      throw error;
    }
    // Reject malformed pages before persisting any transactions or cursor.
    // An invalid cursor must never replace the last committed sync position.
    if (
      !page || !Array.isArray(page.added) ||
      !Array.isArray(page.modified) ||
      !Array.isArray(page.removed) ||
      typeof page.next_cursor !== "string" ||
      typeof page.has_more !== "boolean" ||
      (page.has_more && page.next_cursor === cursor)
    ) {
      return send({ error: "Invalid transaction sync response; no changes saved" }, 502);
    }
    if (page.added.length + page.modified.length + page.removed.length > 500 ||
        additions.length + modifications.length + removals.length +
        page.added.length + page.modified.length + page.removed.length > (env.REAL_BANKING ? 5000 : 497)) {
      return send({ error: "Transaction sync batch too large; no changes saved" }, 503);
    }
    // Reject a repeated cursor anywhere in this pagination attempt.
    // A cycle longer than one page would otherwise consume the page limit.
    if (seenCursors.has(page.next_cursor) && page.has_more) {
      return send({ error: "Repeated transaction sync cursor; no changes saved" }, 502);
    }
    seenCursors.add(page.next_cursor);
    additions.push(...page.added);
    modifications.push(...page.modified);
    removals.push(...page.removed);
    cursor = page.next_cursor;
    hasMore = page.has_more;
  }
  const accounts = await env.DB.prepare(
    "SELECT id FROM bank_accounts WHERE connection_id = ?"
  ).bind(connection.id).all();
  if (env.REAL_BANKING && !await ownsLease()) return json({error:"Sync interrupted"},409);
  const cachedAccounts = env.REAL_BANKING
    ? (await plaid(env, "/accounts/get", {access_token: token})).accounts
    : [];
  const balanceStatements = await saveAccounts(env, connection.id, cachedAccounts, true);
  const accountIds = new Set(
    [...(accounts.results || []).map(a => a.id), ...cachedAccounts.map(a => a.account_id)]
  );
  // Validate Plaid identifiers and required transaction fields before
  // building any statements; malformed payloads must not advance cursor.
  for (const tx of [...additions, ...modifications]) {
    if (!tx || typeof tx.transaction_id !== "string" ||
        !tx.transaction_id || typeof tx.account_id !== "string" ||
        !tx.account_id || typeof tx.amount !== "number" ||
        !Number.isFinite(tx.amount) || !validPlaidDate(tx.date)) {
      return send({ error: "Invalid transaction fields; no changes saved" }, 502);
    }
  }
  for (const tx of [...additions, ...modifications]) {
    if (!accountIds.has(tx.account_id)) {
      return send({ error: "Transaction account mismatch" }, 502);
    }
  }
  for (const tx of removals) {
    if (!tx || typeof tx.transaction_id !== "string" || !tx.transaction_id) {
      return send({ error: "Invalid removed transaction; no changes saved" }, 502);
    }
  }
  // An upsert conflict on a transaction belonging to another account
  // must not silently succeed and advance the Plaid cursor.
  const incoming = [...additions, ...modifications];
  if (incoming.length) {
    const expectedAccounts = new Map();
    for (const tx of incoming) {
      if (expectedAccounts.has(tx.transaction_id) &&
          expectedAccounts.get(tx.transaction_id) !== tx.account_id) {
        return send({ error: "Conflicting transaction account IDs; no changes saved" }, 409);
      }
      expectedAccounts.set(tx.transaction_id, tx.account_id);
    }
    const ids = [...expectedAccounts.keys()];
    // Keep lookup parameter counts small for D1 and SQLite variants.
    for (let offset = 0; offset < ids.length; offset += 90) {
      const chunk = ids.slice(offset, offset + 90);
      const placeholders = chunk.map(() => "?").join(",");
      const existing = await env.DB.prepare(
        `SELECT id, account_id FROM bank_transactions WHERE id IN (${placeholders})`
      ).bind(...chunk).all();
      if ((existing.results || []).some(tx => tx.account_id !== expectedAccounts.get(tx.id))) {
        return send({ error: "Transaction ownership conflict; no changes saved" }, 409);
      }
    }
  }
  // Bound the atomic batch so unusually large syncs fail without
  // advancing the cursor or risking D1 statement/CPU limits.
  // D1 batch executes these statements in a single transaction. The
  // cursor is advanced only if every transaction change succeeds.
  const writes = env.REAL_BANKING ? productionTransactionWrites(env, incoming, removals, connection.id) : {
    statements: [
      ...additions.map(tx => transactionStatement(env, tx)),
      ...modifications.map(tx => transactionStatement(env, tx)),
      ...removals.map(tx => env.DB.prepare(
        `DELETE FROM bank_transactions WHERE id = ?
         AND account_id IN (SELECT id FROM bank_accounts WHERE connection_id = ?)`
      ).bind(tx.transaction_id, connection.id))
    ],
    removalOffset: incoming.length,
    removalCount: removals.length
  };
  const statements = [
    env.DB.prepare(
      `INSERT OR REPLACE INTO plaid_sync_commit_fence (id)
       SELECT CASE WHEN EXISTS (
         SELECT 1 FROM plaid_sync_jobs j JOIN bank_connections c ON c.id = j.connection_id
         WHERE j.connection_id = ? AND j.lease_token = ? AND j.lease_until > unixepoch()
           AND ${eligible} AND COALESCE(j.last_error_code,'') <> 'ITEM_LOGIN_REQUIRED'
           AND c.user_id = ? AND COALESCE(c.sync_cursor, '') = ?
           AND EXISTS (SELECT 1 FROM user_consents u WHERE u.user_id = c.user_id
             AND u.consent_type = 'bank_connection' AND u.withdrawn_at IS NULL
             AND (u.connection_id IS NULL OR u.connection_id = c.id))
           ${env.REAL_BANKING ? `AND EXISTS (SELECT 1 FROM private_banking_access a
             WHERE a.id=1 AND a.enabled=1 AND a.ends_at > unixepoch())` : ""}
           ${env.bankingSession ? `AND EXISTS (SELECT 1 FROM private_banking_sessions s
             WHERE s.owner_id=c.user_id AND s.session_id=? AND s.revoked_at IS NULL
               AND s.expires_at > unixepoch())` : ""}
       ) THEN 1 ELSE 0 END`
    ).bind(connection.id, leaseToken, user.id, initialCursor, ...(env.bankingSession ? [env.bankingSession] : [])),
    ...balanceStatements,
    ...writes.statements,
    env.DB.prepare(
      `UPDATE bank_connections
       SET sync_cursor = ?, last_synced_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`
    ).bind(cursor, connection.id, user.id),
    env.DB.prepare(
      `INSERT INTO security_audit_log
       (id, user_id, action, resource_type, resource_id)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(crypto.randomUUID(), user.id, "transactions_synced", "bank_connection", connection.id)
  ];
  const statementCount = statements.length;
  if (statementCount > 500) {
    return send({ error: "Transaction sync batch too large; no changes saved" }, 503);
  }
  const results = await env.DB.batch(statements);
  added = additions.length;
  modified = modifications.length;
  const removalOffset = 1 + balanceStatements.length + writes.removalOffset;
  removed = results.slice(removalOffset, removalOffset + writes.removalCount)
    .reduce((total, result) => total + (result.meta?.changes || 0), 0);
  return send({
    success: true,
    added,
    modified,
    removed,
    pages,
    has_more: false
  });
}

async function readJson(request, maxBytes = 4096) {
  const raw = await readBody(request, maxBytes);
  try {
    return JSON.parse(decoder.decode(raw));
  } catch {
    const error = Error("Invalid JSON");
    error.status = 400;
    throw error;
  }
}
async function readBody(request, maxBytes) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) return bytes.subarray(0,length);
      if (length + value.byteLength > maxBytes) {
        void reader.cancel().catch(() => {});
        throw Object.assign(Error("Payload too large"), {status: 413});
      }
      bytes.set(value,length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}
export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(processSyncJobs(env).catch(() => {
      console.error("FlowPay scheduled sync unavailable");
    }));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const frontend = env.REAL_BANKING ? env.BANKING_FRONTEND_ORIGIN : FLOWPAY_ORIGIN;
    const allowed = origin === frontend && !!origin;
    const cors = allowed
      ? {
          "Access-Control-Allow-Origin": frontend,
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": env.requireRecordClient
            ? "Content-Type, Authorization, X-FlowPay-Client" : "Content-Type, Authorization",
          "Vary": "Origin"
        }
      : { "Vary": "Origin" };
    const send = (data, status = 200) => json(data, status, cors);
    if (request.method === "OPTIONS") {
      return allowed
        ? new Response(null, { status: 204, headers: cors })
        : send({ error: "Origin not allowed" }, 403);
    }
    if (env.REAL_BANKING && env.maintenanceReceipt && url.pathname !== "/plaid-webhook") {
      return send({code:"BANKING_MAINTENANCE", error:"Private Banking is under maintenance. Please try again later."},503);
    }
    if (env.connectionManagement === false && (restrictedRoutes.has(url.pathname) ||
        url.pathname.toLowerCase().startsWith('/bank-connections/') ||
        (url.pathname === '/consent' && request.method !== 'GET')))
      return send({code:'MANAGEMENT_DISABLED',error:'Bank connection changes are paused.'},403);
    if (env.financialOnly && ((!env.controlledRequest && !financialRoutes.has(request.method+' '+url.pathname)) ||
        url.searchParams.has('refresh') || (url.pathname !== '/plaid-webhook' && !allowed)))
      return send({code:'BANKING_PAUSED',error:'Bank updates are paused.'},403);
    // Compatibility only. All authentication and owner checks still apply.
    if (env.REAL_BANKING && env.requireRecordClient && url.pathname !== "/plaid-webhook" &&
        !(env.financialOnly ? ['records-3'] : ['records-2','records-3']).includes(request.headers.get("X-FlowPay-Client"))) {
      return send({code:"CLIENT_UPDATE_REQUIRED", error:"Reload FlowPay to continue."},409);
    }
    const endpoints = [
      "/me",
      "/test-plaid",
      "/link-token",
      "/reconnect-complete",
      "/plaid-webhook",
      "/exchange-token",
      "/user-data",
      "/bank-accounts",
      "/diagnostics/item-webhook",
      "/diagnostics/fire-webhook",
      "/diagnostics/sync-status",
      "/bank-transactions",
      "/sync-transactions",
      "/consent",
      "/consent/withdraw",
      "/my-data"
    ];
    const attachmentsEnabled=env.REAL_BANKING&&env.ENABLE_FINANCE_RECORD_STORAGE==='true'&&
      env.ENABLE_PRIVATE_ATTACHMENTS==='true'&&env.BANKING_ATTACHMENTS;
    if(attachmentsEnabled)endpoints.push('/workspace-attachment');
    if (env.REAL_BANKING && env.ENABLE_FINANCE_RECORD_STORAGE==='true') endpoints.push('/finance-records','/finance-history');
    if (env.REAL_BANKING) endpoints.push("/banking-usage", "/live-balance", "/paid-requests", "/banking-session", "/banking-enrollment", "/banking-session/approve");
    if (url.pathname === "/" && request.method === "GET") {
      if (env.REAL_BANKING || env.PLAID_ENV !== "sandbox") {
        return send({ error: "Sandbox only" }, 403);
      }
      return send({
        app: "FlowPay Plaid API",
        status: "online",
        plaidEnvironment: "sandbox",
        staging: true,
        endpoints: ["/", ...endpoints]
      });
    }
    // Local workspace operations never call Plaid. They still pass all
    // owner, primary-session, database and post-response access checks.
    const workspaceOnly = !env.maintenanceReceipt && (url.pathname==='/user-data' ||
      url.pathname==='/finance-records' || url.pathname==='/finance-history');
    const productionEnabled = env.REAL_BANKING && !workspaceOnly && await bankingEnabled(env);
    if (env.REAL_BANKING && env.maintenanceReceipt && !productionEnabled)
      return send({error:"Maintenance intake unavailable"},503);
    const localOnly = ["/workspace-attachment", "/finance-records", "/finance-history", "/me", "/user-data", "/bank-accounts", "/bank-transactions",
      "/banking-usage", "/paid-requests", "/consent", "/diagnostics/sync-status",
      "/banking-session", "/banking-enrollment", "/banking-session/approve"].includes(url.pathname);
    if (env.REAL_BANKING ? !productionEnabled && !localOnly : env.PLAID_ENV !== "sandbox") {
      return send({ error: env.REAL_BANKING ? "Banking unavailable" : "Sandbox only",
        ...(env.REAL_BANKING ? {code:"BANKING_UNAVAILABLE"} : {}) }, 403);
    }
    if (url.pathname === "/plaid-webhook") {
      if (request.method !== "POST") return send({ error: "Method not allowed" }, 405);
      try {
        const event = await verifyPlaidWebhook(request, env);
        if (!validPlaidWebhookEvent(event)) {
          return send({ error: "Invalid webhook" }, 401);
        }
        await recordWebhookReceipt(env, event, request.headers.get("Plaid-Verification"));
        if (ctx && !env.maintenanceReceipt) ctx.waitUntil(processSyncJobs(env).catch(() => {
          console.error("FlowPay background sync unavailable");
        }));
        return send({ success: true });
      } catch {
        return send({ error: "Webhook processing unavailable" }, 503);
      }
    }
    const connectionMatch = url.pathname.match(
      /^\/bank-connections\/([0-9a-f-]{36})$/i
    );
    if (!endpoints.includes(url.pathname) && !connectionMatch) {
      return send({ error: "Endpoint not found" }, 404);
    }
    const enrolling = env.REAL_BANKING && url.pathname === "/banking-enrollment" && request.method === "GET";
    let identity;
    try {
      identity = await authenticate(request, env, enrolling);
    } catch {
      return send({ success: false, error: "Unauthorized" }, 401);
    }
    const {sessionId, totpAt, ...user} = identity;
    if (
      !env.STAGING_TEST_USER_ID ||
      user.id !== env.STAGING_TEST_USER_ID
    ) {
      return send({
        success: false,
        error: "Staging access restricted"
      }, 403);
    }
    if (env.REAL_BANKING) {
      const access = env.BANKING_ACCESS;
      const sessionRoute = url.pathname === "/banking-session";
      const approveRoute = url.pathname === "/banking-session/approve";
      const selfService = env.BANKING_SELF_SERVICE_APPROVAL === "true";
      if (approveRoute && (!selfService || request.method !== "POST" || !allowed)) {
        return send({error:"Session approval is unavailable"},403);
      }
      if (!access.bankingOwnerConfigured(env)) {
        return send({error:"Private banking access is closed",code:"BANKING_ACCESS_CLOSED"},503);
      }
      if (sessionRoute && request.method === "POST") {
        if (!allowed) return send({error:"Origin not allowed"},403);
        try {
          await access.revokeBankingSession(env, sessionId);
          return send({success:true});
        } catch {
          return send({error:"Session revocation unavailable"},503);
        }
      }
      const state = await access.bankingAccessState(env, sessionId);
      if (enrolling) {
        return allowed && state?.enrollment_open
          ? send({allowed:true})
          : send({error:"Banking authenticator enrollment is closed"},403);
      }
      if (!state?.access_open) {
        return send({error:"Private banking access is closed",code:"BANKING_ACCESS_CLOSED"},503);
      }
      if (state.session_revoked) {
        return send({error:"This banking session was revoked",code:"BANKING_SESSION_REVOKED"},401);
      }
      if (!state.session_approved && !(sessionRoute && request.method === "GET") && !approveRoute) {
        return send({error:"This banking session needs separate approval",code:"BANKING_SESSION_APPROVAL_REQUIRED"},403);
      }
      if (!(await access.bankSessionIsActive(request, env))) {
        return send({error:"The banking sign-in session could not be verified",code:"BANKING_SESSION_INVALID"},401);
      }
      const latest = await access.bankingAccessState(env, sessionId);
      if (!latest?.access_open) {
        return send({error:"Private banking access is closed",code:"BANKING_ACCESS_CLOSED"},503);
      }
      if (latest.session_revoked) {
        return send({error:"This banking session was revoked",code:"BANKING_SESSION_REVOKED"},401);
      }
      if (sessionRoute && request.method === "GET") {
        return send({session_id:sessionId,approved:!!latest.session_approved,...(selfService?{self_service:true}:{})});
      }
      if (approveRoute) {
        if (totpAt === null) return send({error:"Enter a fresh authenticator code to approve access.",code:"BANKING_TOTP_STALE"},403);
        try {
          const approved = await access.approveBankingSession(env,sessionId,totpAt);
          return approved ? send({approved:true}) : send({error:"Session approval is unavailable"},403);
        } catch {
          return send({error:"Session approval is unavailable"},503);
        }
      }
      if (!latest.session_approved) {
        return send({error:"This banking session needs separate approval",code:"BANKING_SESSION_APPROVAL_REQUIRED"},403);
      }
      if (!(await env.BANKING_POLICY.hasBankingDatabase(env))) {
        return send({error:"Private banking database unavailable"},503);
      }
      env.bankingSession = sessionId;
    }
    if (url.pathname === "/me" && request.method === "GET") {
      return send({ success: true, user, ...(env.REAL_BANKING ? {workspace:"full-guest-staging-private-banking",financialOnly:!!env.financialOnly} : {}) });
    }
    if (!env.DB) {
      return send({ error: "Database unavailable" }, 503);
    }
    try {
      if (env.REAL_BANKING) {
        if (url.pathname.startsWith("/diagnostics/") && url.pathname !== "/diagnostics/sync-status" ||
            url.pathname === "/test-plaid") return send({error: "Endpoint not found"}, 404);
        const result = await env.BANKING_POLICY.handleBankingAdmin({
          env, path: url.pathname, request, allowed, send, user, readJson, productionEnabled,
          getConnection, hasBankConsent, decryptToken, plaid
        });
        if (result) return result;
      }
      // CONSENT: READ
      if (url.pathname === "/consent" && request.method === "GET") {
        const rows = await env.DB.prepare(
          `SELECT id, consent_type, policy_version,
                  granted_at, withdrawn_at, connection_id
           FROM user_consents
           WHERE user_id = ?
           ORDER BY granted_at DESC
           LIMIT 100`
        ).bind(user.id).all();
        return send({
          success: true,
          consents: rows.results || []
        });
      }
      // Withdraw all active bank-connection consents for the signed-in user.
      // Keep connections and encrypted tokens; this endpoint deletes no records.
      if (url.pathname === "/consent/withdraw" && request.method === "POST") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const body = await readJson(request);
        if (body?.consent_type !== "bank_connection") {
          return send({ error: "Expected bank_connection consent_type" }, 400);
        }
        const results = await env.DB.batch([
          env.DB.prepare(
            `UPDATE user_consents SET withdrawn_at = CURRENT_TIMESTAMP
             WHERE user_id = ? AND consent_type = 'bank_connection'
               AND withdrawn_at IS NULL`
          ).bind(user.id),
          env.DB.prepare(
            `INSERT INTO security_audit_log
             (id, user_id, action, resource_type, resource_id)
             VALUES (?, ?, 'consent_withdrawn', 'user', ?)`
          ).bind(crypto.randomUUID(), user.id, user.id)
        ]);
        return send({ success: true, withdrawn: true,
          consents_updated: results[0].meta?.changes || 0 });
      }
      // CONSENT: RECORD
      if (url.pathname === "/consent" && request.method === "POST") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const body = await readJson(request);
        if (
          body?.agreed !== true ||
          !["bank_connection", "privacy_policy"].includes(body.consent_type) ||
          typeof body.policy_version !== "string" ||
          !/^[A-Za-z0-9._-]{1,64}$/.test(body.policy_version)
        ) {
          return send({ error: "Valid explicit consent required" }, 400);
        }
        await ensureUser(env, user.id);
        const consentId = crypto.randomUUID();
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO user_consents
             (id, user_id, consent_type, policy_version)
             VALUES (?, ?, ?, ?)`
          ).bind(
            consentId,
            user.id,
            body.consent_type,
            body.policy_version
          ),
          env.DB.prepare(
            `INSERT INTO security_audit_log
             (id, user_id, action, resource_type, resource_id)
             VALUES (?, ?, 'consent_granted', 'consent', ?)`
          ).bind(
            crypto.randomUUID(),
            user.id,
            consentId
          )
        ]);
        return send({
          success: true,
          consent_id: consentId
        }, 201);
      }
      // BANK DISCONNECTION
      if (connectionMatch && request.method === "DELETE") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const connectionId = connectionMatch[1];
        const connection = await getConnection(env, user.id, connectionId);
        if (!connection) {
          return send({ error: "Connection not found" }, 404);
        }
        const token = await decryptToken(connection, env);
        try {
          const result = await plaid(env, "/item/remove", { access_token: token });
          if (env.REAL_BANKING && result.removed !== true) {
            return send({error: "Plaid did not confirm removal. Try disconnecting again."}, 502);
          }
        } catch (error) {
          if (error.code !== "INVALID_ACCESS_TOKEN") throw error;
        }
        await env.DB.batch([
          env.DB.prepare(
            `DELETE FROM bank_transactions
             WHERE account_id IN (
               SELECT id FROM bank_accounts WHERE connection_id = ?
             )`
          ).bind(connectionId),
          env.DB.prepare(
            "DELETE FROM bank_accounts WHERE connection_id = ?"
          ).bind(connectionId),
          env.DB.prepare(
            "DELETE FROM plaid_sync_jobs WHERE connection_id = ?"
          ).bind(connectionId),
          env.DB.prepare(
            "DELETE FROM bank_connections WHERE id = ? AND user_id = ?"
          ).bind(connectionId, user.id),
          env.DB.prepare(
            `UPDATE user_consents
             SET withdrawn_at = CURRENT_TIMESTAMP
             WHERE user_id = ? AND consent_type = 'bank_connection'
               AND withdrawn_at IS NULL
               AND (connection_id = ? OR (
                 connection_id IS NULL AND NOT EXISTS (
                   SELECT 1 FROM bank_connections WHERE user_id = ?
                 )
               ))`
          ).bind(user.id, connectionId, user.id),
          env.DB.prepare(
            `INSERT INTO security_audit_log
             (id, user_id, action, resource_type, resource_id)
             VALUES (?, ?, 'bank_disconnected', 'bank_connection', ?)`
          ).bind(crypto.randomUUID(), user.id, connectionId)
        ]);
        return send({ success: true, disconnected: true });
      }
      // DELETE ALL USER FINANCIAL DATA
      if (url.pathname === "/my-data" && request.method === "DELETE") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const body = await readJson(request, 1024);
        if (body?.confirmation !== "DELETE MY FLOWPAY DATA") {
          return send({ error: "Deletion confirmation required" }, 400);
        }
        const rows = await env.DB.prepare(
          "SELECT * FROM bank_connections WHERE user_id = ?"
        ).bind(user.id).all();
        for (const connection of rows.results || []) {
          const token = await decryptToken(connection, env);
          try {
            await plaid(env, "/item/remove", { access_token: token });
          } catch (error) {
            if (error.code !== "INVALID_ACCESS_TOKEN") throw error;
          }
        }
        await env.DB.batch([
          env.DB.prepare(
            `DELETE FROM bank_transactions
             WHERE account_id IN (
               SELECT a.id FROM bank_accounts a
               JOIN bank_connections c ON c.id = a.connection_id
               WHERE c.user_id = ?
             )`
          ).bind(user.id),
          env.DB.prepare(
            `DELETE FROM bank_accounts
             WHERE connection_id IN (
               SELECT id FROM bank_connections WHERE user_id = ?
             )`
          ).bind(user.id),
          env.DB.prepare(
            `DELETE FROM plaid_sync_jobs WHERE connection_id IN (
              SELECT id FROM bank_connections WHERE user_id = ?
            )`
          ).bind(user.id),
          env.DB.prepare(
            "DELETE FROM bank_connections WHERE user_id = ?"
          ).bind(user.id),
          env.DB.prepare(
            "DELETE FROM user_data WHERE user_id = ?"
          ).bind(user.id),
          env.DB.prepare(
            "DELETE FROM user_consents WHERE user_id = ?"
          ).bind(user.id),
          env.DB.prepare(
            "DELETE FROM security_audit_log WHERE user_id = ?"
          ).bind(user.id),
          env.DB.prepare(
            "DELETE FROM users WHERE id = ?"
          ).bind(user.id)
        ]);
        return send({
          success: true,
          deleted: true,
          auth_account_deleted: false,
          message: "D1 records deleted. Supabase account remains active."
        });
      }
      const financeRoute=url.pathname==='/finance-records'||url.pathname==='/finance-history';
      const recordsEnabled=env.REAL_BANKING&&env.ENABLE_FINANCE_RECORD_STORAGE==='true';
      const financeIdentity={workspace:'private-banking',owner:user.id};
      if(financeRoute){
        if(!recordsEnabled)return send({error:'Endpoint not found'},404);
        if(!allowed)return send({error:'Origin not allowed'},403);
        try{
          if(!await financeActive(env.DB,financeIdentity))return send({error:'Record storage is inactive'},409);
          if(url.pathname==='/finance-history'&&request.method==='GET'){
            const before=Number(url.searchParams.get('before')??Number.MAX_SAFE_INTEGER);
            return send(await readHistory(env.DB,financeIdentity,before));
          }
          if(url.pathname==='/finance-records'&&request.method==='GET'){
            return send(await readFinancePage(env.DB,financeIdentity,url.searchParams.get('kind'),url.searchParams.get('after')??''));
          }
          if(url.pathname==='/finance-records'&&request.method==='POST'){
            const body=await readJson(request,70*1024);
            if(!body)return send({error:'Invalid or oversized correction'},400);
            if(body.event?.op==='undo'&&typeof body.event.target!=='string')return send({error:'Undo requires an audit event'},400);
            return send(await applyCorrection(env.DB,financeIdentity,body));
          }
          return send({error:'Method not allowed'},405);
        }catch(error){
          return error.status?send({error:error.message},error.status):send({error:'Unable to access financial records'},503);
        }
      }
      if(url.pathname==='/workspace-attachment'){
        if(!attachmentsEnabled)return send({error:'Endpoint not found'},404);
        if(!allowed)return send({error:'Origin not allowed'},403);
        if(!await financeActive(env.DB,financeIdentity))return send({error:'Record storage is inactive'},409);
        const id=url.searchParams.get('id');
        if(!/^[a-f0-9-]{36}$/.test(id??''))return send({error:'Invalid attachment identifier'},400);
        const store=attachmentStorage(env.BANKING_ATTACHMENTS);
        if(request.method==='GET'){
          const object=await store.read(financeIdentity,id);
          if(!object)return send({error:'Attachment not found'},404);
          const bytes=object.bytes??new Uint8Array(await object.arrayBuffer());
          return send({type:object.httpMetadata.contentType,base64:b64encode(bytes)});
        }
        if(request.method!=='POST')return send({error:'Method not allowed'},405);
        const attachment=await readJson(request,3*1024*1024);
        if(typeof attachment?.base64!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(attachment.base64)){
          return send({error:'Invalid attachment data'},400);
        }
        try{
          return send(await store.upload(financeIdentity,{id,purpose:attachment.purpose,
            type:attachment.type,bytes:b64decode(attachment.base64)}));
        }catch(error){
          if(error.message==='Attachment format or size is unsupported'||error.name==='InvalidCharacterError'){
            return send({error:'Attachment format or size is unsupported'},400);
          }
          if(error.message==='Attachment identifier is already used'||error.message==='Attachment insertion conflict'){
            return send({error:'Attachment identifier is already used'},409);
          }
          return send({error:'Attachment upload unavailable'},503);
        }
      }
      let residualWorkspace=false;
      if(env.REAL_BANKING&&url.pathname==='/user-data'){
        const hasFence=await env.DB.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='fp_legacy_fence'").first();
        residualWorkspace=Boolean(hasFence&&await env.DB.prepare('SELECT 1 FROM fp_legacy_fence WHERE workspace=? AND owner=?')
          .bind(financeIdentity.workspace,user.id).first());
        if(env.financialOnly&&!residualWorkspace)return send({error:'Record storage required'},503);
        if(residualWorkspace&&(!recordsEnabled||!await financeActive(env.DB,financeIdentity))){
          return send({error:'Private workspace storage is temporarily unavailable'},503);
        }
      }
      // CLOUD STORAGE: READ
      if (url.pathname === "/user-data" && request.method === "GET") {
        const accept=request.headers.get('Accept')||'';
        if(env.REAL_BANKING&&accept.startsWith('application/vnd.flowpay.workspace-v1+json')){
          const result=await workspacePage(env.DB,financeIdentity,residualWorkspace,accept);
          if(!result)return send({error:'Invalid workspace cursor'},400);
          if(result.conflict)return send({error:'Workspace changed during loading'},409);
          const active=residualWorkspace||(recordsEnabled&&await financeActive(env.DB,financeIdentity));
          return send({success:true,...result,...(active?{financeRecords:true}:{}),
            ...(residualWorkspace?{coreRecords:true}:{}),
            ...(residualWorkspace&&attachmentsEnabled?{privateAttachments:true}:{})});
        }
        const row = residualWorkspace ? await readCoreWorkspace(env.DB,financeIdentity) : await env.DB.prepare(
          `SELECT data_json, revision, updated_at
           FROM user_data WHERE user_id = ?`
        ).bind(user.id).first();
        if(residualWorkspace&&!row)return send({error:"Private workspace storage is temporarily unavailable"},503);
        const financeRecords=recordsEnabled&&await financeActive(env.DB,financeIdentity);
        return send(row ? {
          success: true,
          ...(financeRecords?{financeRecords:true}:{}),
          ...(residualWorkspace?{coreRecords:true}:{}),
          ...(residualWorkspace&&attachmentsEnabled?{privateAttachments:true}:{}),
          exists: true,
          data: row.data??JSON.parse(row.data_json),
          revision: row.revision,
          updated_at: row.updated_at
        } : {
          success: true,
          exists: false,
          data: null,
          revision: 0,
          updated_at: null
        });
      }
      // Synthetic generators use reserved IDs. Existing records can remain or
      // be deleted, but real sessions cannot introduce new sample rows.
      const fictional=row=>row && (row.fictional===true||/^(?:sample-|sample23-|guest-(?:rent|electric|insurance|paycheck)$)/.test(row.id));
      function samples(data){
        const raw=data?.records?.['flowpay_guest_v2:budget'];
        if(typeof raw!=='string')return [];
        const budget=JSON.parse(raw);
        const found=[];
        for(const [key,rows] of Object.entries({...budget,...budget?.moneyPlanning})){
          if(Array.isArray(rows))for(const row of rows)if(fictional(row))found.push(JSON.stringify([key,row]));
        }
        return found;
      }
      // CLOUD STORAGE: WRITE
      if (url.pathname === "/user-data" && request.method === "PUT") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const body = await readJson(request, 512 * 1024);
        if(residualWorkspace){
          if(env.financialOnly && body?.statementImport)return send({error:'Statement imports are paused'},403);
          if(body?.financeProtocol!==2)return send({error:'Refresh FlowPay to save these records'},409);
          try{
            if(!body.statementImport&&Array.isArray(body.changes)){
              for(const change of body.changes){
                if(!fictional(change?.value))continue;
                const prior=await env.DB.prepare('SELECT value FROM fp_core_record WHERE workspace=? AND owner=? AND kind=? AND id=?')
                  .bind(financeIdentity.workspace,user.id,change.kind,change.id).first();
                if(!prior||JSON.stringify(JSON.parse(prior.value))!==JSON.stringify(change.value))
                  return send({error:'Sample records are disabled'},400);
              }
              const refs=new Map();
              for(const {kind,value} of body.changes.filter(Boolean)){
                const purpose=kind==='debtAccounts'?'debt-logo':kind==='planning:assets'?'upkeep-photo':null;
                const source=kind==='debtAccounts'?value?.appearance?.logo:value?.photo;
                if(!purpose||typeof source!=='string'||!source.startsWith('fp-attachment:'))continue;
                const id=source.slice('fp-attachment:'.length);
                if(!/^[a-f0-9-]{36}$/.test(id))return send({error:'Invalid attachment reference'},400);
                refs.set(purpose+':'+id,{purpose,id});
              }
              if(refs.size>20)return send({error:'Too many attachment references in one change'},400);
              if(refs.size){
                if(!attachmentsEnabled)return send({error:'Private attachments unavailable'},503);
                const store=attachmentStorage(env.BANKING_ATTACHMENTS);
                for(const {purpose,id} of refs.values()){
                  if(!await store.hasImage(financeIdentity,id,purpose))return send({error:'Attachment not found'},409);
                }
              }
            }
            const result=body.statementImport?await writeStatementImport(env.DB,financeIdentity,body.statementImport):
              await writeCoreWorkspace(env.DB,financeIdentity,body);
            return send(result);
          }
          catch(error){return error.status?send({error:error.message},error.status):send({error:'Unable to save workspace records'},503);}
        }
        if (
          !body ||
          !Number.isSafeInteger(body.revision) ||
          body.revision < 0 ||
          !body.data ||
          typeof body.data !== "object" ||
          Array.isArray(body.data)
        ) {
          return send({ error: "Expected revision and data object" }, 400);
        }
        if(recordsEnabled&&await financeActive(env.DB,financeIdentity)){
          if(body.financeProtocol!==1)return send({error:'Refresh FlowPay to save this workspace'},409);
          const packed=body.data.records?.['flowpay_guest_v2:budget'];
          if(typeof packed==='string'){
            let budget;
            try{budget=JSON.parse(packed);}catch{return send({error:'Invalid budget'},400);}
            if(!budget||typeof budget!=='object'||Array.isArray(budget)||Object.hasOwn(budget,'finance')){
              return send({error:'Finance uses record storage'},409);
            }
          }
        }
        if(env.REAL_BANKING){
          try{
            const proposed=samples(body.data);
            if(proposed.length){
              const prior=await env.DB.prepare('SELECT data_json FROM user_data WHERE user_id=?').bind(user.id).first();
              const allowedSamples=samples(JSON.parse(prior?.data_json??'{}'));
              for(const row of proposed){
                const index=allowedSamples.indexOf(row);
                if(index<0)return send({error:'Sample records are disabled'},400);
                allowedSamples.splice(index,1);
              }
            }
          }catch{return send({error:'Invalid private budget'},400);}
        }
        const serialized = JSON.stringify(body.data);
        if (encoder.encode(serialized).byteLength > 500 * 1024) {
          return send({ error: "Data too large" }, 413);
        }
        await ensureUser(env, user.id);
        let result;
        if (body.revision === 0) {
          result = await env.DB.prepare(
            `INSERT OR IGNORE INTO user_data
             (user_id, data_json, revision)
             VALUES (?, ?, 1)`
          ).bind(user.id, serialized).run();
        } else {
          result = await env.DB.prepare(
            `UPDATE user_data SET
               data_json = ?,
               revision = revision + 1,
               updated_at = CURRENT_TIMESTAMP
             WHERE user_id = ? AND revision = ?`
          ).bind(serialized, user.id, body.revision).run();
        }
        if (result.meta?.changes !== 1) {
          const current = await env.DB.prepare(
            "SELECT revision FROM user_data WHERE user_id = ?"
          ).bind(user.id).first();
          return send({
            success: false,
            error: "Revision conflict",
            current_revision: current?.revision || 0
          }, 409);
        }
        return send({
          success: true,
          revision: body.revision + 1
        });
      }
      // PLAID CONNECTIVITY
      if (url.pathname === "/test-plaid" && request.method === "GET") {
        const result = await plaid(env, "/institutions/get", {
          count: 1,
          offset: 0,
          country_codes: ["US"]
        });
        return send({
          success: true,
          message: "Connected to Plaid Sandbox",
          institutionsReturned: result.institutions?.length || 0
        });
      }
      // PLAID LINK TOKEN
      if (url.pathname === "/link-token" && request.method === "POST") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const body = request.body ? await readJson(request) : {};
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return send({error: "Invalid request body"}, 400);
        }
        let connection = null;
        if (body.connection_id !== undefined) {
          if (typeof body.connection_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.connection_id)) {
            return send({error: "Invalid connection_id"}, 400);
          }
          connection = await getConnection(env, user.id, body.connection_id);
          if (!connection) return send({error: "Connection not found"}, 404);
          if (suspended(connection.sync_error)) return send({error:"Connection unavailable",code:connection.sync_error},409);
        }
        if (!(await hasBankConsent(env, user.id, connection?.id))) {
          return send({ error: "Bank connection consent required" }, 403);
        }
        if (env.REAL_BANKING) await encryptionKey(env);
        const redirectUri = configuredPlaidUrl(env.PLAID_REDIRECT_URI || env.PLAID_OAUTH_REDIRECT_URI, frontend, env.REAL_BANKING ? "/private-banking" : "/");
        const webhookUri = configuredPlaidUrl(env.PLAID_WEBHOOK_URL, new URL(request.url).origin, "/plaid-webhook");
        const result = await plaid(env, "/link/token/create", {
          client_name: "FlowPay",
          language: "en",
          country_codes: ["US"],
          ...(connection ? {access_token: await decryptToken(connection, env)} : {
            products: ["transactions"],
            ...(env.REAL_BANKING ? {
              transactions: {days_requested: 30},
              account_filters: {
                depository: {account_subtypes: ["checking", "savings"]},
                credit: {account_subtypes: ["credit card"]}
              }
            } : {})
          }),
          user: { client_user_id: user.id },
          ...(redirectUri ? { redirect_uri: redirectUri } : {}),
          ...(webhookUri ? { webhook: webhookUri } : {})
        });
        return send({
          success: true,
          link_token: result.link_token,
          expiration: result.expiration
        });
      }
      // Link update mode keeps the existing Item and access token. Verify the
      // Item's current state before releasing a login-required job for retry.
      if (url.pathname === "/reconnect-complete" && request.method === "POST") {
        if (!allowed) return send({error: "Origin not allowed"}, 403);
        const body = await readJson(request);
        if (typeof body?.connection_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.connection_id)) {
          return send({error: "Invalid connection_id"}, 400);
        }
        const connection = await getConnection(env, user.id, body.connection_id);
        if (!connection) return send({error: "Connection not found"}, 404);
        if (!(await hasBankConsent(env, user.id, connection.id))) {
          return send({error: "Bank connection consent required"}, 403);
        }
        if (suspended(connection.sync_error)) return send({error:"Connection unavailable",code:connection.sync_error},409);
        const result = await plaid(env, "/item/get", {access_token: await decryptToken(connection, env)});
        if (!result.item || result.item.item_id !== connection.item_id ||
            !Object.hasOwn(result.item, "error")) {
          return send({error: "Unable to verify bank connection"}, 502);
        }
        if (result.item.error !== null) {
          return send({error: "Bank connection still needs attention"}, 409);
        }
        const saved = await env.DB.batch([
          env.DB.prepare(
            `UPDATE plaid_sync_jobs SET generation = generation + 1,
             attempts = 0, next_attempt_at = 0, last_error_code = NULL,
             lease_token = '', lease_until = 0
             WHERE connection_id = ? AND last_error_code = 'ITEM_LOGIN_REQUIRED'
               AND EXISTS (SELECT 1 FROM bank_connections c WHERE c.id = plaid_sync_jobs.connection_id AND c.user_id = ?)
               AND EXISTS (SELECT 1 FROM user_consents u WHERE u.user_id = ?
                 AND u.consent_type = 'bank_connection' AND u.withdrawn_at IS NULL
                 AND (u.connection_id IS NULL OR u.connection_id = plaid_sync_jobs.connection_id))`
          ).bind(connection.id, user.id, user.id),
          env.DB.prepare(
            `INSERT INTO security_audit_log (id, user_id, action, resource_type, resource_id)
             SELECT ?, ?, 'bank_reconnected', 'bank_connection', ? WHERE changes() = 1`
          ).bind(crypto.randomUUID(), user.id, connection.id)
        ]);
        if (!(await getConnection(env, user.id, connection.id))) return send({error: "Connection not found"}, 404);
        if (!(await hasBankConsent(env, user.id, connection.id))) {
          return send({error: "Bank connection consent required"}, 403);
        }
        const queued = (saved[0].meta?.changes || 0) > 0;
        if (queued && ctx) ctx.waitUntil(processSyncJobs(env).catch(() => {
          console.error("FlowPay reconnected bank sync unavailable");
        }));
        return send({success: true, sync_queued: queued});
      }
      // EXCHANGE PUBLIC TOKEN
      if (url.pathname === "/exchange-token" && request.method === "POST") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const body = await readJson(request);
        if (
          typeof body?.public_token !== "string" ||
          !body.public_token.startsWith("public-") ||
          body.public_token.length > 1000
        ) {
          return send({ error: "Invalid public token" }, 400);
        }
        if (!(await hasBankConsent(env, user.id))) {
          return send({ error: "Bank connection consent required" }, 403);
        }
        await encryptionKey(env);
        if (env.REAL_BANKING) {
          const digest = await crypto.subtle.digest("SHA-256", encoder.encode(body.public_token));
          if (!(await env.BANKING_POLICY.reserveAction(env, b64encode(new Uint8Array(digest)), "exchange", 300))) {
            return send({error: "This bank connection is already being processed"}, 409);
          }
        }
        const exchanged = await plaid(
          env,
          "/item/public_token/exchange",
          { public_token: body.public_token }
        );
        const existing = await env.DB.prepare(
          `SELECT id FROM bank_connections
           WHERE user_id = ? AND item_id = ?`
        ).bind(user.id, exchanged.item_id).first();
        if (existing) {
          return send({
            success: true,
            connection_id: existing.id,
            already_connected: true
          });
        }
        // Persist the Item before any follow-up request, so it remains removable.
        const accounts = env.REAL_BANKING ? null : await plaid(env, "/accounts/get", {
          access_token: exchanged.access_token
        });
        const encrypted = await encryptToken(exchanged.access_token, env);
        await ensureUser(env, user.id);
        const connectionId = crypto.randomUUID();
        await env.DB.prepare(
          `INSERT INTO bank_connections
           (id, user_id, institution_name, item_id,
            encrypted_access_token, token_iv)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).bind(
          connectionId,
          user.id,
          typeof body.institution_name === "string"
            ? body.institution_name.slice(0, 150)
            : null,
          exchanged.item_id,
          encrypted.encrypted,
          encrypted.iv
        ).run();
        if (env.REAL_BANKING) {
          const item = await plaid(env, "/item/get", {access_token: exchanged.access_token});
          const institutionId = item.item?.institution_id;
          if (!institutionId) return send({error: "Institution could not be verified. Disconnect this Item and retry."}, 502);
          try {
            await env.DB.prepare("UPDATE bank_connections SET institution_id=? WHERE id=?")
              .bind(institutionId, connectionId).run();
          } catch (error) {
            const duplicate = await env.DB.prepare(
              "SELECT id FROM bank_connections WHERE user_id=? AND institution_id=?"
            ).bind(user.id, institutionId).first();
            if (!duplicate) throw error;
            try {
              const removal = await plaid(env, "/item/remove", {access_token: exchanged.access_token});
              if (removal.removed !== true) throw Error("Removal not confirmed");
            } catch (removalError) {
              if (removalError.code !== "INVALID_ACCESS_TOKEN") {
                return send({error: "Duplicate Item needs removal. Disconnect the new connection."}, 502);
              }
            }
            await env.DB.prepare("DELETE FROM bank_connections WHERE id=?").bind(connectionId).run();
            return send({success: true, connection_id: duplicate.id, already_connected: true});
          }
          const sync = await runConnectionSync(env, user.id, connectionId);
          return send({success: true, connection_id: connectionId, sync_complete: sync.ok});
        }
        await saveAccounts(env, connectionId, accounts.accounts || []);
        await audit(env, user.id, "bank_connected", "bank_connection", connectionId);
        return send({
          success: true,
          connection_id: connectionId,
          accounts_saved: accounts.accounts?.length || 0
        });
      }
      // Read-only, authenticated, staging-only Plaid webhook diagnostic.
      // Never expose the Item ID, access token, or Plaid's raw response.
      if (url.pathname === "/diagnostics/item-webhook" && request.method === "POST") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const body = await readJson(request);
        if (typeof body?.connection_id !== "string" ||
            !/^[0-9a-f-]{36}$/i.test(body.connection_id)) {
          return send({ error: "Invalid connection_id" }, 400);
        }
        const connection = await getConnection(env, user.id, body.connection_id);
        if (!connection) return send({ error: "Connection not found" }, 404);
        if (!(await hasBankConsent(env, user.id, connection.id))) {
          return send({ error: "Bank connection consent required" }, 403);
        }
        const accessToken = await decryptToken(connection, env);
        const item = await plaid(env, "/item/get", { access_token: accessToken });
        const actual = item?.item?.webhook;
        const expected = configuredPlaidUrl(
          env.PLAID_WEBHOOK_URL, new URL(request.url).origin, "/plaid-webhook"
        );
        return send({
          success: true,
          webhook_configured: typeof actual === "string" && actual.length > 0,
          webhook_matches_staging: !!expected && actual === expected,
          expected_webhook_configured: !!expected
        });
      }
      // Explicitly requested Sandbox-only test webhook for an owned, consented connection.
      // Plaid's acknowledgement is not proof of delivery; check Worker logs separately.
      if (url.pathname === "/diagnostics/fire-webhook" && request.method === "POST") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const body = await readJson(request);
        if (typeof body?.connection_id !== "string" ||
            !/^[0-9a-f-]{36}$/i.test(body.connection_id)) {
          return send({ error: "Invalid connection_id" }, 400);
        }
        const connection = await getConnection(env, user.id, body.connection_id);
        if (!connection) return send({ error: "Connection not found" }, 404);
        if (!(await hasBankConsent(env, user.id, connection.id))) {
          return send({ error: "Bank connection consent required" }, 403);
        }
        const expected = configuredPlaidUrl(
          env.PLAID_WEBHOOK_URL, new URL(request.url).origin, "/plaid-webhook"
        );
        if (!expected) return send({ error: "Staging webhook not configured" }, 503);
        const accessToken = await decryptToken(connection, env);
        const item = await plaid(env, "/item/get", { access_token: accessToken });
        if (item?.item?.webhook !== expected) {
          return send({ error: "Staging webhook does not match this connection" }, 409);
        }
        await plaid(env, "/sandbox/item/fire_webhook", {
          access_token: accessToken,
          webhook_type: "TRANSACTIONS",
          webhook_code: "SYNC_UPDATES_AVAILABLE"
        });
        return send({ success: true, accepted_by_plaid: true, delivery_verified: false });
      }
      // BANK ACCOUNTS
      if (url.pathname === "/bank-accounts" && request.method === "GET") {
        const refresh = !env.REAL_BANKING && url.searchParams.get("refresh") === "true";
        if (refresh) {
          const connections = await env.DB.prepare(
            "SELECT * FROM bank_connections WHERE user_id = ?"
          ).bind(user.id).all();
          for (const connection of connections.results || []) {
            if (!(await hasBankConsent(env, user.id, connection.id))) {
              return send({ error: "Bank connection consent required" }, 403);
            }
          }
          for (const connection of connections.results || []) {
            const token = await decryptToken(connection, env);
            const result = await plaid(env, "/accounts/get", {
              access_token: token
            });
            await saveAccounts(env, connection.id, result.accounts || []);
            await audit(env, user.id, "balances_refreshed", "bank_connection", connection.id);
          }
        }
        const rows = await env.DB.prepare(
          `SELECT a.id, a.name, a.mask, a.type, a.subtype,
                  a.current_balance, a.available_balance,
                  a.balance_updated_at,${env.REAL_BANKING ? " a.currency," : ""}
                  c.id AS connection_id, c.institution_name
           FROM bank_accounts a
           JOIN bank_connections c ON c.id = a.connection_id
           WHERE c.user_id = ?
           ORDER BY c.created_at DESC, a.name`
        ).bind(user.id).all();
        return send({
          success: true,
          accounts: env.REAL_BANKING ? await attachStoredBalances(env.DB, user.id, rows.results || []) : rows.results || []
        });
      }
      // Authenticated job status for the caller's own connection.
      if (url.pathname === "/diagnostics/sync-status" && request.method === "GET") {
        const connection = await getConnection(env, user.id, url.searchParams.get("connection_id") || "");
        if (!connection) return send({error: "Connection not found"}, 404);
        const job = await env.DB.prepare(
          "SELECT * FROM plaid_sync_jobs WHERE connection_id = ?"
        ).bind(connection.id).first();
        return send({
          suspended: suspended(job?.last_error_code),
          pending: !!job && !suspended(job.last_error_code) && job.generation > job.processed_generation,
          requires_reconnect: job?.last_error_code === "ITEM_LOGIN_REQUIRED",
          running: !!job && job.lease_until > Math.floor(Date.now() / 1000),
          attempts: job?.attempts || 0,
          next_retry_at: suspended(job?.last_error_code) ? null : job?.next_attempt_at || null,
          last_synced_at: connection.last_synced_at || null
        });
      }
      // TRANSACTION SYNCHRONIZATION
      if (url.pathname === "/sync-transactions" &&
          request.method === "POST") {
        if (!allowed) return send({ error: "Origin not allowed" }, 403);
        const body = await readJson(request);
        if (typeof body?.connection_id !== "string") {
          return send({ error: "Missing connection_id" }, 400);
        }
        const connection = await getConnection(
          env, user.id, body.connection_id
        );
        if (!connection) {
          return send({ error: "Connection not found" }, 404);
        }
        if (!(await hasBankConsent(env, user.id, connection.id))) {
          return send({ error: "Bank connection consent required" }, 403);
        }
        if (suspended(connection.sync_error)) return send({error:"Connection unavailable",code:connection.sync_error},409);
        if (!env.financialOnly && body.restore_grant !== undefined)
          return send({error:"Restoration window closed"},403);
        if (env.financialOnly) {
          env.claimedGrant = await claimGrant(env,user.id,connection.id,body.restore_grant);
          if (!env.claimedGrant) return send({error:"Controlled sync unavailable"},403);
          env.claimedGrant.next = '/transactions/sync';
        } else if (env.REAL_BANKING && !(await env.BANKING_POLICY.reserveAction(env, connection.id, "refresh", 60))) {
          return send({error: "Please wait one minute between refreshes"}, 429);
        }
        return runConnectionSync(env, user.id, connection.id, send);

      }
      // TRANSACTION HISTORY
      if (url.pathname === "/bank-transactions" &&
          request.method === "GET") {
        const beforeDate = env.REAL_BANKING ? url.searchParams.get("before_date") : null;
        const beforeId = env.REAL_BANKING ? url.searchParams.get("before_id") : null;
        if ((beforeDate || beforeId) && (!validPlaidDate(beforeDate) || !beforeId || beforeId.length > 256)) {
          return send({error: "Invalid transaction cursor"}, 400);
        }
        const rows = await env.DB.prepare(
          `SELECT t.id, t.account_id, t.amount,
                  t.transaction_date, t.merchant_name,${env.REAL_BANKING ? " t.pending_transaction_id, t.currency," : ""}
                  t.description, t.pending, t.category,
                  a.name AS account_name, c.institution_name
           FROM bank_transactions t
           JOIN bank_accounts a ON a.id = t.account_id
           JOIN bank_connections c ON c.id = a.connection_id
           WHERE c.user_id = ? ${beforeDate ? "AND (t.transaction_date,t.id) < (?,?)" : ""}
           ORDER BY t.transaction_date DESC, t.id DESC
           LIMIT 200`
        ).bind(user.id, ...(beforeDate ? [beforeDate, beforeId] : [])).all();
        return send({
          success: true,
          transactions: rows.results || []
        });
      }
      return send({ error: "Method not allowed" }, 405);
    } catch (error) {
      console.error(
        "FlowPay API error:",
        error.code || "INTERNAL_ERROR"
      );
      if (error.status === 400 || error.status === 413) {
        return send({ success: false, error: error.message }, error.status);
      }
      return send({
        success: false,
        error: "Request failed"
      }, 500);
    }
  }
};
