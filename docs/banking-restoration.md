# Controlled banking restoration

Operator plan only. No production steps have been executed by this change. Record the owner approval, operator, time, source and artifact hashes, binding identities, guard manifest, receipt high-water mark and result at each checkpoint. Stop on drift or ambiguous results. Keep raw identifiers, financial data and keys out of logs. Use the authoritative successor throughout.

## Release candidate and last verified baseline

Revision 168 was the last verified successor state. It included 873 core records, 16 bills, one paycheck, 817 statement transactions, 108 bank transactions, 58 financial classifications, 58 financial history entries and six manual balance observations. The two newest activity entries marked bills paid. The inbox held three pending AjmN deliveries. There were zero leases, 84 original guards, 73 successor guards and two active legacy fences. E850 remained unsuspended with 30 attempts. Read the current revision and compare owner edits before freezing. Preserve all legitimate changes and use the newest verified state for backup. Never force the baseline revision.

Use cloudflare/successor-banking-worker.mjs, the matched Private Banking frontend and the existing production identifiers. Keep the existing authentication, owner, MFA, origin, credentials, redirect, webhook and spending protections. Preserve compatibility date 2026-11-08, CPU limit 100 ms and five-minute cron. Verify actual deployment settings before making any change. The dry-run build configuration is not a production deployment manifest.

Keep the following literal string flags throughout all stages.

~~~text
ENABLE_PRODUCTION_BANKING=true
ENABLE_FINANCE_RECORD_STORAGE=true
ENABLE_LIVE_BALANCE=false
ENABLE_PRIVATE_ATTACHMENTS=false
ENABLE_BANK_CONNECTION_MANAGEMENT=false
~~~

| Stage | PRIVATE_BANKING_MAINTENANCE | PRIVATE_FINANCIAL_ONLY | PRIVATE_BANKING_RESTORATION | Inbox |
|---|---|---|---|---|
| New candidate under full maintenance | true | false | false | hold |
| Financial-only before replay | true | true | false | hold |
| Controlled restoration and forward recovery | true | true | true | hold, replay or direct |
| Approved automatic sync with management blocked | false | false | false | direct only |

Before each advance verify the immutable configuration, successor and inbox UUIDs and absence of any alternative application binding. Verify the client and Worker agree that connection management is disabled. With the restriction active, Link, exchange, repair initiation, disconnection, delete-all, consent writes, paid operations and provider diagnostics are blocked at the server. Outbound Plaid calls are limited to transaction sync, cached account retrieval and webhook key verification. The existing one-page grant limit applies to controlled sync. A missing or malformed management flag keeps management closed. Even an explicit opt-in cannot open management during restoration.

## 1. Provider evidence and previous writers

Complete the Production Dashboard review in [FINANCIAL-ONLY](../cloudflare/FINANCIAL-ONLY.md) through cutover, including the earliest failed attempts. Owner evidence for 12/18/2026 through 12/20/2026 Eastern showed no removal or visible sync after the 12/19/2026, 2:29 PM hold, three acknowledged webhooks and three key lookups. AjmN previously succeeded and E850 failed. None of that proves current health, pre-cutoff request completion or version retirement.

Local evidence comes from successor-163-transition.jsonl, the two archived successor bundles and the revision 163 verification record. The two bundle SHA-256 values match the ledger (cabc3770... and cbd287d5...). Configuration fingerprints alone cannot reconstruct immutable bindings.

| Archived version or class | Reachable operations and required evidence |
|---|---|
| Original DB, including backup version fcca9880-1793-4790-beba-5e20781c8040 and transition predecessor f0ce1062-5621-48cc-8952-137825e7881a | Separate D1 and permanent guards isolate SQL. A pre-maintenance invocation may already have acquired a token or lease. Earlier normal handlers could call sync, accounts, Link, exchange or removal. Guards cannot cancel outbound calls. Check each immutable version and pending requests. Held handlers can still verify webhook keys and touch the shared inbox. |
| Held successor 2dd6dedf-8cc2-49e1-9bf2-d7c12eb4db4d and 7d11b49b-8366-4c68-8162-0d9d237c9226 | With maintenance true, ordinary HTTP exits before banking and cron selects maintenanceTick. Webhooks can fetch verification keys. Earlier replay or direct receipt code could mutate jobs using pre-fix semantics, including login repair. Exclude those consumers before release. |
| Financial-only 4a414b0c-c341-479f-b33b-e58b00fe9b77 | The financial-only branch skips cron, requires hold and allows only webhook key retrieval externally. Old requests can fail after leaving hold. Confirm redelivery and do not route new traffic there. |
| Proposed successor | Restoration requires both maintenance and financial-only. Cron reconciles receipts only. Direct events update receipts and jobs without provider sync. Only a claimed owner grant can call sync and accounts. New signed deliveries may require key lookup. |

The last authorized read-only inspection found 19 versions. Versions 1 through 9 had production banking disabled, 10 through 14 had it enabled on the original, 15 and 16 were held on the original, 17 and 18 were held on the successor and 19 served financial-only access. Preview URLs were disabled. The inspection could not independently reconstruct every older executable or prove completion of accepted provider work. Check for drift with authorization before the window. Enumerate all immutable versions, deployment history, alternate routes, previews, service bindings, cron and administrative writers. Match source, flags, secrets by binding name only, DB UUIDs and inbox. Check for accepted or outstanding provider work and verify old handlers cannot receive or finish unsafe operations, using control-plane or provider drain evidence. Allocation and elapsed time alone are insufficient. Stop if unresolved. No credential rotation is assumed.

## 2. Recovery password

Confirm owner custody of the independently verified re-export and its new password. If another replacement is needed, obtain approval, verify the installed exportable key F705070AF2F6C56AB80298408AF1746651F18692 and export that same key to a unique new protected PFX with secure local confirmation and no overwrite. Independently decrypt revision 163 with the file alone, compare hash and key identity, and secure the password separately. Never log it, replace the certificate or remove older artifacts.

## 3. Controlled maintenance and exclusion

Obtain approval for the outage and guard changes. Confirm owner sign-out, administrative freeze and writer exclusion. Verify successor 2966e732-12ba-4d1a-9a92-b4723a81ac78, inbox 4999248f-e0fe-480d-b961-d1c3515670c5 in hold, original 2541d171-bfaf-4094-b7d0-13490a778b5c permanently guarded (84), successor 73 retained guards, active legacy fences, record storage and no leases. Reconcile legitimate changes since revision 168. Enter full maintenance with financial-only and restoration false, maintenance true. Confirm blocked access and held intake. Drain requests, restore the 11 financial guards to reach 84 and verify exact SQL using the scripts in cloudflare/scripts/financial-guards.mjs and maintenance-guards.mjs.

## 4. Successor recovery point

Obtain backup approval. Capture a fresh encrypted consistent successor snapshot with schema, record revisions, classifications, manual observations, cursor digests, job state, audit and per-table checksums. Checkpoint the isolated inbox separately by sequence, applied state and fingerprints while preserving arrivals. Independently decrypt with the verified PFX, check ciphertext and plaintext hashes, restore offline and verify all rows, foreign keys, indexes, triggers and reconstructed financial history. Do not use the original revision 163 backup as current authority.

## 5. Tested artifacts

Obtain deployment approval. Verify exact reviewed Worker and frontend builds, exclusive successor binding, inbox, access window, MFA, origin, 100 ms CPU, five-minute schedule, record storage and production banking true, live balance and private attachments false. Deploy under full maintenance in hold. Confirm endpoint denial, traffic, immutable flags, guard manifest, old-writer exclusion and intake before proceeding.

## 6. E850 suspension

Obtain separate approval for this one-row repair.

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

## 7. Minimum guard release and recovery mode

Obtain approval for each guard group. Verify exact names and SQL, zero leases and a table diff after each group. Never change original guards or either legacy fence.

- Restore the 11 financial operations from financial-guards.mjs. Release INSERT on plaid_webhook_receipts and INSERT/UPDATE on plaid_sync_jobs for reconciliation. Expect 70 successor guards.
- Set PRIVATE_BANKING_RESTORATION, PRIVATE_FINANCIAL_ONLY and PRIVATE_BANKING_MAINTENANCE all to the literal string true. Keep the successor entry point and all other protections. Verify hold, owner financial access, no live grants, rejected manual sync, blocked automatic work and held webhook intake. Obtain owner sign-in with fresh MFA. Pause ordinary editing during comparisons.
- Only immediately before approved sync, release INSERT on plaid_sync_commit_fence, bank_balance_observations, bank_transaction_changes and security_audit_log, INSERT/UPDATE on bank_accounts, INSERT/UPDATE/DELETE on bank_transactions, UPDATE on bank_connections and UPDATE on real_banking_cooldowns. Expect 59 guards. For each grant temporarily release only cooldown INSERT and reinstall in the same atomic operator batch. Never release job DELETE or receipt DELETE during controlled operation.

## 8. Reconcile the inbox

Obtain explicit approval before leaving hold. Confirm the recovery path below. Review every fingerprint and owner. Expect three AjmN deliveries, SYNC_UPDATES_AVAILABLE, DEFAULT_UPDATE and TRANSACTIONS_REMOVED. Investigate extras and any older generic ITEM ERROR with missing details. Set hold to replay only with a conditional one-row change in the isolated inbox. Observe scheduled reconciliation in sequence. Review LOGIN_REPAIRED independently before marking it reviewed. A repeated fingerprint conflicts with its durable receipt and cannot enqueue twice. Distinct signed deliveries may still represent related events.

Check each applied marker against its receipt. Only the new SYNC_UPDATES_AVAILABLE adds a generation among these three. Expect AjmN 7/6 if all three are new with no intervening work. Confirm unchanged cursors, E850 and Capital One. Require zero unapplied and atomic transition to direct. Arrivals before the flip join the queue. Later arrivals use the same receipt transaction directly. Reconcile delivery failures against provider logs. No provider sync is initiated here.

## 9. One approved connection at a time

Obtain separate approval for AjmN, then only after checkpoint 10 for 6oDd. Require direct, current account coverage, verified institution, saved cursor and last success, consent, no conflicting grant or live lease, reviewed generation pair and no terminal or login error. Require exact owner, connection and full Item identity in private operator memory. Verify no outstanding retry delay. Never grant E850.

Within the temporary INSERT release in step 7 bind ?1 to a never-reused resource consisting of restore: plus a lowercase random UUID, ?2 to connection key, ?3 to owner, ?4 to full Item and ?5 and ?6 to the reviewed generation and processed generation. Use only a 120-second approval.

~~~sql
INSERT INTO real_banking_cooldowns(resource,action,expires_at)
SELECT ?1,'allow:'||c.id||':'||j.generation||':'||j.processed_generation,unixepoch()+120
FROM bank_connections c JOIN plaid_sync_jobs j ON j.connection_id=c.id
WHERE c.id=?2 AND c.user_id=?3 AND c.item_id=?4 AND c.institution_id IS NOT NULL
  AND c.last_synced_at IS NOT NULL AND length(c.sync_cursor)>0
  AND j.generation=?5 AND j.processed_generation=?6 AND j.next_attempt_at<=unixepoch()
  AND coalesce(j.last_error_code,'') IN ('','SYNC_UNAVAILABLE')
  AND EXISTS(SELECT 1 FROM bank_accounts WHERE connection_id=c.id)
  AND NOT EXISTS(SELECT 1 FROM plaid_sync_jobs WHERE lease_until>unixepoch())
  AND NOT EXISTS(SELECT 1 FROM real_banking_cooldowns
    WHERE resource=?1 OR (resource GLOB 'restore:*' AND expires_at>unixepoch()))
RETURNING expires_at;
~~~

Require exactly one result and restored INSERT guard. The owner reloads Banking tools, checks the institution and confirms Sync once. The disabled button and syncing status indicate work in progress. If the outcome is unclear or the page closes, do not click again. Review the spent marker, provider log, job, cursor and audit before any fresh authorization. The Worker consumes the grant to spent before dispatch, then obtains the matching lease. A spent grant blocks other grants until expiry. Recheck job, cursor, receipt and audit before another approval. Keep spent rows for reconciliation. Do not reissue on timeout.

Each approval allows at most one /transactions/sync page and one /accounts/get. Two single-page successes need four calls. More pages or a pagination mutation stop publication. Repeating the same one-page limit cannot resolve a persistent multi-page backlog. Stop for separately authorized bounded pagination work. No live balance, refresh, Link or removal requests. Stored deliveries need no calls. New webhook verification keys and separately approved retries may add calls. [Plaid billing](https://plaid.com/docs/account/billing/) describes Transactions subscriptions and typically free /accounts/get. Confirm actual contract costs and approve possible charges before the window. Suspension alone does not end billing.

## 10. Integrity checkpoint after each Item

Compare account ownership, currency and coverage, additions, changes and archived removals, pending-to-posted links, unique transaction IDs and totals. Verify cursor advancement, processed generation, later queued events, audit, grant consumption, zero leases, foreign keys, classification links, manual observations, record versions and all unrelated financial digests. Reconcile legitimate owner writes separately. Stop on unexpected differences, unresolved missing accounts or provider errors. Never merge by institution.

## 11. Restore automation

Only after separate approval, verify direct mode, no unresolved receipts, expired grants, healthy jobs, no leases and audited queued generations. Retain the controlled releases and restore normal receipt cleanup DELETE on plaid_webhook_receipts and manual cooldown INSERT. Check consent before enabling cancellation paths. Keep unrelated writes guarded. Deploy reviewed normal mode with restoration, financial-only and maintenance explicitly false and ENABLE_BANK_CONNECTION_MANAGEMENT still false. Require the local restricted-route and automatic cron tests to pass against the release code. In production inspect immutable flags and the authenticated banking-usage response for connection_management=false and live_configured=false. Never probe destructive routes against real Items. This enables webhook dispatch and scheduled retries immediately. Verify the next five-minute cycle, provider calls and no E850 attempts. Check that stored balances and manual estimates remain correctly distinguished.

## 12. Restricted functionality

Keep live balances, paid requests, Link, reconnect, disconnect, consent changes, attachments and statement imports restricted until their distinct provider calls, permissions, client affordances, guard dependencies, costs and recovery have been reviewed and approved. Guard denial alone cannot prevent external side effects. Before step 11 verify independent route restrictions. If this cannot be established, remain in restoration mode. Re-enabling connection management requires separate explicit owner approval, verification of all newly reachable operations and their database guard dependencies, and a reviewed configuration change to ENABLE_BANK_CONNECTION_MANAGEMENT=true with all three mode flags explicitly false. Keep live balances disabled independently. Do not release remaining guards wholesale.

## 13. Owner acceptance

Verify desktop and mobile reload, sign-in, saved balances, account status, history, classifications, cross-device persistence and sync timestamps. Confirm no duplicate accounts, stale balance claims, E850 activity or unexplained charges. Record final versions, guards, inbox state, audit and counts. Retain all recovery artifacts.

## Interruption at any checkpoint

Before replay, hold permits a return to reviewed financial-only configuration after draining and verifying its exact guard profile. Once replay begins never reverse the inbox, drop deliveries or rebind the original. Keep the restoration Worker in place with no new grants. If replay must stop, obtain approval to pause scheduled dispatch while keeping HTTP intake available. Reconcile durable receipt and applied markers and resume from the first unapplied fingerprint. In direct mode keep receipt and job writes available. Let outstanding approvals expire and verify invocation completion and lease state. An expired lease alone does not prove provider completion. For a lost response inspect spent marker, provider logs, audit, cursor and generation before a fresh approval. If a commit succeeded but job completion did not, reconcile forward from the stored cursor. Reinstall only sync-specific guards after drain. Financial access can continue in restoration mode whenever inbox and integrity checks pass. Otherwise enter full maintenance retaining intake, pause dispatch and investigate. After normal activation, exclude normal writers before returning to restoration mode. Never overwrite newer records with a snapshot.
