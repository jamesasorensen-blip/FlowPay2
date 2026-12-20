# Private Banking financial-only release

Local candidate. No release authority. Never run a synthetic driver against production.

## Sequence after explicit approval

1. Maintain the owner sign-out and administrative freeze. Verify the latest approved
   commit, service identities and original 2541d171-bfaf-4094-b7d0-13490a778b5c,
   successor 2966e732-12ba-4d1a-9a92-b4723a81ac78 and inbox
   4999248f-e0fe-480d-b961-d1c3515670c5 against the transition ledger. Verify
   84 exact guards on each application DB, both legacy fences, zero leases and
   active sessions, unchanged jobs, cursors and audit, inbox schema and hold.
   Check the access window covers the planned session and intake. Do not change
   the window or enrollment automatically. The verification-key path requires
   banking policy eligibility even when intake is held.
2. Use scripts/successor-copy.mjs capture and validate on both primaries against
   approved independent expectations. Require revision 163, exact table hashes,
   equivalent definitions and trigger order, source, reconstructed core and
   full history. Stop on drift. Retain the ledger under D:\FlowPay-Backup.
   - Combined cb213d8ecac2d68ae834dec3db489fbbdae705d7ff11f71ad157fbe342b10294
   - Source 458dd22e4bce3cc8447d9adb54afabd91a0f63b3f68a5455491d5f8f4abeca02
   - Core 42889e2fd47405dd3bb6cb47ad1b7450e74bbbba02025ed529b7ba91e13826dd
3. Before any guard release, take a fresh, unique CMS-encrypted successor
   snapshot under D:\FlowPay-Backup. Include all rows and schema from capture.
   Record UUID, revision, per-table hashes, UTF-8 plaintext and ciphertext hashes.
   Keep plaintext in memory. Use recipient F705070AF2F6C56AB80298408AF1746651F18692.
   Independently decrypt with FlowPay-Phase1-Recovery-reexport.pfx through a
   secure local prompt using an ephemeral key without installed-key fallback.
   Verify private key, thumbprint, plaintext hash, then reconstruct in isolated
   memory and recheck all digests, schema, fences, jobs, ownership and history.
   Preserve prior artifacts. A previous legacy recovery check is insufficient.
4. Keep PRIVATE_BANKING_MAINTENANCE=true, ENABLE_PRODUCTION_BANKING=true,
   ENABLE_FINANCE_RECORD_STORAGE=true, ENABLE_PRIVATE_ATTACHMENTS=false,
   ENABLE_LIVE_BALANCE=false. Build successor-banking-worker.mjs. First stage
   with PRIVATE_FINANCIAL_ONLY=false. Preserve 100 ms, secrets, auth, URLs,
   cron, exclusive BANKING_DB_V2 and the existing inbox. Verify held responses.
   Fast-forward feature/guest-private-banking to the approved SHA and manually
   deploy the matching Render frontend with automatic deploy off. Verify health,
   asset hashes and records-3 client. No old tabs or pending local drafts.
5. Recheck the backup, frozen state and inbox. With separate guard authorization,
   print the SQL offline with node cloudflare/scripts/financial-guards.mjs release.
   Apply the 11 reviewed statements in one atomic D1 batch only to the successor
   while still fully held. Read back inspection and run verifyFinancialGuards.
   Verify original 84, successor 73, both fences, no DML and no leases. On an
   ambiguous result read the primary before any retry. Never run full release.
   Session insert/update permits approval and revocation. Core insert/update/delete
   and residual update permit revision-checked changes. Request insert/update,
   classification insert/update and event insert permit atomic corrections.
   All banking, audit, consent, access-window, legacy, archive, statement-import
   and other guard definitions stay installed.
6. With explicit access approval set only PRIVATE_FINANCIAL_ONLY=true in the
   successor Worker. This grants limited access even with maintenance true.
   Verify exact version at 100%, intended flags and bindings, inbox hold, no
   scheduled processing, and rejected bank mutations. Verify no live, Link,
   paid or provider traffic. Only necessary webhook verification-key lookups
   under existing policy are permitted. Never set inbox replay or direct.
7. Owner signs in from a fresh tab with password and TOTP and approves that
   session. This already writes session state. Check dashboard, calendar,
   Money Map, Insights, Upkeep and debt against the owner's records. Check
   manual balance, saved retrieval times, pending obligations and Daily Safe
   to Spend independently. Require separate approval for a specific reversible
   financial edit. Record before state, change one field, verify revision,
   exact changed rows and reload. Restore the field through the same API only
   if authorized and verify again. Verify job, cursor, audit, inbox and guards.
8. On failure return to a held successor with financial-only false and inbox
   hold. Stop access, restore the exact missing guards from the offline restore
   output, re-read both profiles and reconcile in-flight writes. After any
   session, financial or receipt write or uncertainty, recover forward on the
   successor. Capture current state, validate all new events, requests, residual
   revision, jobs and receipts, and use reconstruct for review. Never overwrite
   the successor with revision 163. Keep original permanently guarded.

## Separate provider review

Open https://dashboard.plaid.com/developers/logs for Production. Start at
12/18/2026, 12:00 AM Eastern and review through now, then repeat just before
resumption. The first hold began 12/19/2026, 2:29 PM Eastern. Include earlier
unresolved operations and record the dashboard zone. Inspect API activity,
Link and webhook delivery for all three Items and any unexpected new Items.
Review /transactions/sync, /transactions/refresh, /accounts/get,
/accounts/balance/get, /item/get, /item/remove, /item/public_token/exchange,
/link/token/create, /item/access_token/invalidate, /item/webhook/update and
/webhook_verification_key/get. Match retries and provider request IDs, success,
failures, timeouts and missing outcomes. Reconcile Item inventory, pending jobs,
cursor state, held deliveries and charges. Share redacted summaries only.
A quiet interval is not proof that no prior request can start. Obtain provider
drain evidence or separately approve isolating old credentials and reconciling
accepted actions. Never rely on credential changes to cancel accepted work.
