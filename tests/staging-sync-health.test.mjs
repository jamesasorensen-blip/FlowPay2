import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { buildSyncHealthQuery } from '../scripts/staging-sync-health.mjs';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

test('rejects invalid identifiers before emitting SQL', () => {
  for (const value of ['', undefined, "'; DELETE FROM bank_connections; --", 'not-an-id']) {
    assert.throws(() => buildSyncHealthQuery(value), /tester UUID/);
  }
});

test('read-only health query separates retry, reconnect and lease states without other owners', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE bank_connections(id TEXT, user_id TEXT);
      CREATE TABLE plaid_sync_jobs(connection_id TEXT, generation INTEGER,
      processed_generation INTEGER, last_error_code TEXT, next_attempt_at INTEGER,
      lease_until INTEGER, lease_token TEXT);`);
    const now = db.prepare('SELECT unixepoch() n').get().n;
    const add = (id, owner, generation, processed, code, due, lease, token = '') => {
      db.prepare('INSERT INTO bank_connections VALUES (?, ?)').run(id, owner);
      db.prepare('INSERT INTO plaid_sync_jobs VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, generation, processed, code, due, lease, token);
    };
    add('complete', A, 1, 1, null, 0, 0);
    add('due', A, 2, 1, null, now - 900, 0);
    add('fresh', A, 2, 1, null, 0, 0);
    add('retry', A, 2, 1, 'SYNC_UNAVAILABLE', now + 300, 0);
    add('reconnect', A, 2, 1, 'ITEM_LOGIN_REQUIRED', 0, 0);
    add('leased', A, 2, 1, null, now - 100, now + 100, 'busy');
    add('expired', A, 2, 1, null, now - 600, now - 10, 'expired');
    add('foreign', B, 10, 0, null, now - 99999, now - 100, 'foreign');
    const before = JSON.stringify(db.prepare('SELECT * FROM plaid_sync_jobs ORDER BY connection_id').all());
    const row = db.prepare(buildSyncHealthQuery(A)).get();
    assert.equal(row.total_jobs, 7);
    assert.equal(row.pending_jobs, 6);
    assert.equal(row.reconnect_required, 1);
    assert.equal(row.retry_waiting, 1);
    assert.equal(row.runnable_jobs, 3);
    assert.equal(row.leased_jobs, 1);
    assert.equal(row.expired_leases, 1);
    assert.ok(row.max_scheduled_delay_seconds >= 900 && row.max_scheduled_delay_seconds < 905);
    assert.equal(row.runnable_without_due_timestamp, 1);
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM plaid_sync_jobs ORDER BY connection_id').all()), before);
    const empty = db.prepare(buildSyncHealthQuery('33333333-3333-4333-8333-333333333333')).get();
    for (const [key, value] of Object.entries(empty)) if (key !== 'observed_at') assert.equal(value, 0, key);
  } finally { db.close(); }
});
