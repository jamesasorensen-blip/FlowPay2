import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { itemConsentStatus, recordWebhookReceipt, saveAccounts } from "../candidates/staging-worker-consent-expiry.mjs";

test("uses the Plaid expiry timestamp and allows sync until the expiry boundary", () => {
  const expiration = "2026-12-06T12:00:00Z";
  const item = { consent_expiration_time: expiration };
  assert.equal(itemConsentStatus(item, Date.parse("2026-11-29T11:59:59Z")), "active");
  assert.equal(itemConsentStatus(item, Date.parse("2026-11-29T12:00:00Z")), "expiring");
  assert.equal(itemConsentStatus(item, Date.parse(expiration)), "expired");
  assert.equal(itemConsentStatus({ consent_expiration_time: null }), "active");
  assert.throws(() => itemConsentStatus({ consent_expiration_time: "invalid" }));
});

test("a renewed expiry replaces the old status on the next Item read", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  assert.equal(itemConsentStatus({ consent_expiration_time: "2026-12-06T11:59:59Z" }, now), "expired");
  assert.equal(itemConsentStatus({ consent_expiration_time: "2027-01-05T12:00:00Z" }, now), "active");
});

test("verified expiry notices enqueue only the eligible owner's Item and deduplicate deliveries", async () => {
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec(`
      CREATE TABLE bank_connections(id TEXT, user_id TEXT, item_id TEXT);
      CREATE TABLE bank_accounts(id TEXT PRIMARY KEY, connection_id TEXT, name TEXT, mask TEXT,
        type TEXT, subtype TEXT, current_balance REAL, available_balance REAL, balance_updated_at TEXT);
      CREATE TABLE bank_transactions(id TEXT PRIMARY KEY, account_id TEXT REFERENCES bank_accounts(id));
      CREATE TABLE user_consents(id TEXT, user_id TEXT, consent_type TEXT, withdrawn_at TEXT, connection_id TEXT, granted_at TEXT);
      CREATE TABLE plaid_webhook_receipts(id TEXT PRIMARY KEY, webhook_type TEXT, webhook_code TEXT, received_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE plaid_sync_jobs(connection_id TEXT PRIMARY KEY, generation INTEGER);
      INSERT INTO bank_connections VALUES ('owned', 'tester', 'item-owned'), ('foreign', 'another', 'item-foreign');
      INSERT INTO user_consents VALUES ('consent', 'tester', 'bank_connection', NULL, 'owned', CURRENT_TIMESTAMP);
    `);
    sql.exec(readFileSync(new URL("../staging-migrations/001-pending-disconnect.sql", import.meta.url), "utf8"));
    sql.exec(readFileSync(new URL("../staging-migrations/002-new-accounts-notice.sql", import.meta.url), "utf8"));
    const db = {
      prepare(query) {
        const statement = sql.prepare(query);
        let values = [];
        return {
          bind(...args) { values = args; return this; },
          first() { return statement.get(...values); },
          all() { return { results: statement.all(...values) }; },
          run() { return statement.run(...values); }
        };
      },
      batch(statements) { for (const statement of statements) statement.run(); }
    };
    const env = {DB: db, STAGING_TEST_USER_ID: "tester"};
    const notice = {webhook_type: "ITEM", webhook_code: "PENDING_DISCONNECT", item_id: "item-owned"};
    await recordWebhookReceipt(env, notice, "fixture-delivery");
    const readMarker = id => sql.prepare("SELECT pending_disconnect_receipt AS marker FROM bank_connections WHERE id=?").get(id).marker;
    const marker = readMarker("owned");
    assert.match(marker, /^[a-f0-9]{64}$/);
    await recordWebhookReceipt(env, notice, "fixture-delivery");
    await recordWebhookReceipt(env, {...notice, item_id: "item-foreign"}, "foreign-delivery");
    sql.exec("UPDATE user_consents SET withdrawn_at = CURRENT_TIMESTAMP");
    await recordWebhookReceipt(env, notice, "withdrawn-delivery");
    assert.equal(sql.prepare("SELECT count(*) AS count FROM plaid_sync_jobs").get().count, 1);
    assert.equal(sql.prepare("SELECT generation FROM plaid_sync_jobs WHERE connection_id='owned'").get().generation, 1);
    assert.equal(readMarker("owned"), marker);
    assert.equal(readMarker("foreign"), null);
    sql.exec("UPDATE bank_connections SET pending_disconnect_receipt = NULL WHERE id='owned'; UPDATE user_consents SET withdrawn_at=NULL");
    await recordWebhookReceipt(env, notice, "fixture-delivery");
    assert.equal(readMarker("owned"), null);
    await recordWebhookReceipt(env, {...notice, webhook_code: "NEW_ACCOUNTS_AVAILABLE"}, "launch-center-delivery");
    const newAccountsMarker = id => sql.prepare("SELECT new_accounts_receipt AS marker FROM bank_connections WHERE id=?").get(id).marker;
    assert.match(newAccountsMarker("owned"), /^[a-f0-9]{64}$/);
    await recordWebhookReceipt(env, {...notice, webhook_code: "NEW_ACCOUNTS_AVAILABLE", item_id: "item-foreign"}, "foreign-new-accounts");
    assert.equal(newAccountsMarker("foreign"), null);
    await saveAccounts(env, "owned", [{account_id: "old-account"}, {account_id: "retained-account"}]);
    await saveAccounts(env, "foreign", [{account_id: "foreign-account"}]);
    sql.exec("INSERT INTO bank_transactions VALUES ('historical', 'old-account')");
    await saveAccounts(env, "owned", [{account_id: "new-account"}, {account_id: "retained-account"}],
      {replaceSelection: true});
    assert.deepEqual(
      sql.prepare("SELECT id FROM bank_accounts WHERE connection_id='owned' AND is_shared=1 ORDER BY id").all().map(row => row.id),
      ["new-account", "retained-account"]
    );
    assert.equal(sql.prepare("SELECT is_shared FROM bank_accounts WHERE id='foreign-account'").get().is_shared, 1);
    assert.equal(sql.prepare("SELECT account_id FROM bank_transactions WHERE id='historical'").get().account_id, "old-account");
    assert.equal(sql.prepare("SELECT count(*) AS count FROM plaid_webhook_receipts WHERE webhook_code='NEW_ACCOUNTS_AVAILABLE'").get().count, 1);
    assert.equal(sql.prepare("SELECT generation FROM plaid_sync_jobs WHERE connection_id='owned'").get().generation, 1);
    assert.equal(readMarker("owned"), null);
  } finally {
    sql.close();
  }
});
