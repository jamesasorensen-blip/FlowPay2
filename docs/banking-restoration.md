# Controlled banking restoration

Planning only. Each production stage requires owner authorization. Keep financial-only access until the approved maintenance interval. Never switch back to the original database. Never merge by institution, relink, disconnect, reset a cursor or clear a suspension automatically.

## Entry and recovery point

1. Finish the owner's Plaid Dashboard review including earlier failures and all activity through the proposed cutover. No observed removal or sync after cutoff in the reviewed range does not prove retirement. Identify every successor-bound version, trigger, route, preview URL, admin writer and outstanding invocation. Verify no older code can apply receipts, clear suspension, consume replay, run sync or call Plaid outside the approved window. Require evidence of retirement or effective exclusion, including cron and background work. Stop on uncertainty, unexpected requests or conflicting ownership.
2. Confirm successor BANKING_DB_V2 UUID 2966e732-12ba-4d1a-9a92-b4723a81ac78, isolated inbox in hold, original 84 guards, successor 73 exact retained guards from cloudflare/scripts/financial-guards.mjs, zero leases, active legacy fences and record storage. Verify owner, access window, consent, current revision and digests. Reconcile changes since revision 166 including intentional manual observations. Compare bank inventory below. Stop on unexplained drift.
3. Obtain sign-out and administrative freeze, enter full maintenance with PRIVATE_BANKING_MAINTENANCE=true and PRIVATE_FINANCIAL_ONLY=false, verify blocked application access and held intake. Drain prior requests and restore the 11 financial guards for a verified 84 on the successor. Capture a fresh encrypted successor backup, schema, record versions, audit, classifications, manual observations, job state, cursor digests and a separate inbox checkpoint by sequence and fingerprint. Preserve new arrivals. Verify ciphertext hash, independently decrypt with owner PFX in isolation, restore offline, compare all counts and digests and check foreign keys. Stop on any discrepancy. Never overwrite previous backups.
4. Deploy only reviewed Worker and frontend artifacts in maintenance, preserve security, bindings, record storage, 100 ms CPU, disabled live balance and disabled attachments. Verify immutable version, traffic, client assets, webhook intake and old-writer exclusion again. Apply no banking release until those checks pass. Use exact guard definitions from cloudflare/scripts/maintenance-guards.mjs. Rehearse the selected guard profile against the current schema offline before release.

## E850 conditional suspension

Require independent exact Item match to the failed provider request, not just the redacted prefix. Bind full values privately in memory, never log them. Verify Wells Fargo E850 has no accounts, transactions, imported history, cursor or successful sync. Verify Wells Fargo AjmN has one account, 92 transactions, generation 6/6 and a cursor. Capital One 6oDd has two accounts, 16 transactions, 3/3 and a cursor. Match the original retry deadline to the frozen ledger. Stop if any expected value differs.

In one atomic successor batch release only maintenance_stop_plaid_sync_jobs_UPDATE, apply the following parameterized statement, then reinstall that exact guard. Bind ?1 to the reviewed connection key, ?2 to the owner key and ?3 to the exact Plaid Item. Require one returned row, all 84 guards and an independent reread showing only the error code changed. Zero rows means stop and inspect, including after an ambiguous acknowledgement.

~~~sql
UPDATE plaid_sync_jobs
SET last_error_code = 'ITEM_NOT_FOUND'
WHERE connection_id = ?1 AND generation = 1 AND processed_generation = 0
  AND attempts = 30 AND last_error_code = 'SYNC_UNAVAILABLE'
  AND next_attempt_at = 1797709805 AND lease_until = 0 AND lease_token = ''
  AND NOT EXISTS (SELECT 1 FROM plaid_sync_jobs WHERE lease_until > unixepoch())
  AND (SELECT count(*) FROM bank_connections
       WHERE user_id = ?2 AND substr(item_id,1,4) = 'E850') = 1
  AND EXISTS (SELECT 1 FROM bank_connections c
       WHERE c.id = ?1 AND c.user_id = ?2 AND c.item_id = ?3
         AND substr(c.item_id,1,4) = 'E850' AND c.institution_id IS NULL
         AND c.institution_name = 'Wells Fargo'
         AND coalesce(c.sync_cursor,'') = '' AND c.last_synced_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM bank_accounts a WHERE a.connection_id = c.id))
RETURNING attempts, generation, processed_generation, next_attempt_at, last_error_code;
~~~

Keep the historical deadline even though the scheduler excludes the job. Verify unavailable status with zero imported accounts. Require separate identity, consent and provider review and explicit approval before any future recovery. Do not reconnect merely because E850 failed. AjmN coverage and present health still require verification.

## Replay and controlled sync

1. Before leaving hold, approve the execution controls and recovery plan in step 2. The inbox trigger allows only hold to replay to direct. There is no supported return to hold. If the next stage is blocked, remain in financial-only hold before entering the window. In full maintenance release only INSERT on plaid_webhook_receipts and INSERT and UPDATE on plaid_sync_jobs. Reconcile every held fingerprint and owner before authorizing hold to replay. Expected AjmN events are SYNC_UPDATES_AVAILABLE, DEFAULT_UPDATE and TRANSACTIONS_REMOVED. Investigate differences and extra arrivals. Review any old generic ITEM ERROR against provider evidence because older intake may have lost the specific error. Never auto-approve LOGIN_REPAIRED. Observe the scheduled tick, oldest first, one durable receipt per fingerprint. Only a new SYNC_UPDATES_AVAILABLE queues a generation for these three events. Expect 7/6 if all three were new and no other work arrived. Confirm zero unapplied, mode direct, unchanged E850 and 6oDd. Keep maintenance enabled. Interrupted replay resumes by fingerprint and applied marker, never delete or rewind deliveries.
2. Require separate approval for outbound requests and bank writes. Normal mode permits webhook-driven and scheduled processing automatically. Before opening it, isolate owner access, pause scheduled dispatch, drain prior executions and establish a verified way to prevent unsolicited webhook-driven sync while retaining deliveries. The current flags alone do not allow manual-only execution. If exclusive execution cannot be demonstrated, stop for a separately reviewed control or explicit approval of bounded automatic activity. Do not block webhook delivery or silently exceed the request budget.
3. For an authorized controlled opening, restore only session INSERT/UPDATE if needed. Keep the replay releases. Add INSERT on plaid_sync_commit_fence, bank_balance_observations, bank_transaction_changes and security_audit_log, INSERT/UPDATE on bank_accounts, INSERT/UPDATE/DELETE on bank_transactions, UPDATE on bank_connections and INSERT/UPDATE on real_banking_cooldowns for manual refresh. Normal webhook cleanup needs DELETE on plaid_webhook_receipts. Check REPLACE trigger behavior before opening. Leave job DELETE, consent, Link, disconnect, paid, legacy and other unrelated writes guarded. Stop on any unexpected guard failure. Only after direct mode and these gates may maintenance be disabled with financial-only false.
4. Use a single authorized sync for AjmN from its saved cursor. Count an already completed queued run instead of repeating it. Verify commit and compare history before one equivalent check for 6oDd. Never call E850. For each Item verify owner/account mapping, unique transaction IDs, additions, modified and removed versions, pending-to-posted links, currency and totals, classifications and absence of duplicate imports. Check cursor progression, processed generation, audit, zero leases and foreign keys. Compare manual balance observations, financial records and classifications against the backup. Stop on missing coverage, stale data, unexpected charges or unexplained changes. Verify current account coverage before deciding whether any Wells Fargo action is needed.
5. Only with approval restore financial writes per the 11-operation allowlist, normal five-minute scheduling and authorized access. Verify no stale balance is labeled current, no repeated E850 calls, and no unexpected automatic work. Monitor receipts, retries and audit across at least one scheduled interval. Any broader release requires separate review.

## Request budget and interruption

The current real sync needs at least one /transactions/sync and one /accounts/get per successful Item, four calls total for two single-page successes. Additional has_more pages and mutation restarts cost additional calls. Authorize a ceiling and verify it can be enforced before opening. No /transactions/refresh, live balance, Link, removal or repair is needed. Stored verified deliveries need no provider requests. Budget separately for necessary verification keys for new arrivals. [Plaid billing](https://plaid.com/docs/account/billing/) describes Transactions subscriptions and typically free /accounts/get. Actual contract charges, including verification keys, are unconfirmed. Suspension does not cancel billing.

Before authoritative changes, restore the verified guarded configuration if necessary. After any write, freeze new dispatch, re-enter maintenance, preserve intake and drain leases, compare durable receipts, jobs, cursors, audit and guard manifest to the last signed checkpoint. Reinstall only missing guards after drain. Resolve uncertain commits by rereading before retry. Resume forward from committed cursors and unapplied fingerprints. Never restore a stale snapshot over newer writes. Financial-only requires hold, so do not switch it on with replay or direct mode. If safe re-entry cannot be proven, stay in guarded maintenance for owner review.
