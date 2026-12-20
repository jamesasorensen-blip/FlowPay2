# Previous writers and a separate D1 authority

Local feasibility only. This does not authorize exit or replace the existing
maintenance runbook. Prefer documented complete provider drain confirmation
if available. Do not deploy this candidate to the original database.

An epoch check in new code leaves old SQL unchanged. Revision and ownership
checks can still match, lease fences protect specific batches, and the legacy
fence covers the legacy workspace. A different D1 UUID keeps every queued
statement addressed to its original database, even during a successor commit.
The original stays permanently guarded. Neither database grants the other
access. Service credentials, DDL operators and administrative API tokens must
remain under separate exclusive custody.

## Required gates for a future cutover

1. Rehearse with two disposable hosted application databases and an isolated
   inbox before any production authorization. Use synthetic data and no real
   credentials for external integrations. Test binding metadata, old and new
   handlers, late receipts, failed replay and full recovery. Verify storage,
   read and write allowances. The existing synthetic subset restore is not
   a full production copier.
2. Under freeze, recheck the original 84 guards, source and all table hashes,
   legacy fence, sessions, leases, jobs, backups and inbox hold. Restore a
   consistent **post-migration** snapshot into an unbound, distinct UUID.
   Verify schema, triggers, indexes, sequences, data types, exact rows across
   all 28 tables, owner, complete history and reconstructed financial state.
   Verify all 84 guards on both databases. Keep encrypted recovery evidence
   and the UUID mapping. On interruption, inspect both before continuing.
3. Require an independent control-plane check of the exact new UUID, unchanged
   inbox UUID and absence of old or alternate app bindings, privileged API
   tokens, preview routes and unintended versions. Binding labels cannot
   establish this. Deploy only the successor entry point held, then the matched
   frontend. Recheck live metadata and gates. The client marker is compatibility
   only. Require clean reload, fresh MFA and no stale drafts.
4. Keep the original guarded indefinitely. Only after separate approvals can
   the successor guards be released, then replay, then normal access using
   the existing runbook. Keep the inbox attached for this candidate. Verify
   old held ticks cannot mark a failed receipt and reconcile late direct-mode
   delivery failures and retries. A database boundary does not cancel already
   authorized Plaid actions or invalidate credentials. Resolve external risks
   before release. Do not count provider retry as proof of delivery.
5. Before any successor commit, including replay, a verified identical original
   can remain the held target if the inbox is still on hold. If a commit is
   ambiguous, stop and reconcile receipts, jobs and both databases. After
   divergence, hold the successor and recover forward there. Never rebind to
   the stale source, reset the inbox or remove the source guards.

Run node cloudflare/scripts/check-successor-local.mjs with Wrangler's Miniflare
available on NODE_PATH. The predecessor is loaded from Git 9a4aefe, not a
byte-level attestation of the deployed bundle. Two small independent fixtures
exercise isolation, not snapshot copying. No production access is needed.
