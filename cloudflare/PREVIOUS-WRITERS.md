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

## Hosted successor verification, 12/20/2026

The subset restore mentioned above remains unchanged. The full 28-table
implementation is in scripts/successor-copy.mjs. It uses guarded SELECTs and
bounded SQL in memory. Native SQL dump import can exceed the D1 statement
limit for the legacy row. No raw dump, authentication material or customer
data belongs in logs or the repository.

Run scripts/successor-fixture.mjs with Node for local positive and negative
checks. The isolated paid rehearsal uses scripts/hosted-successor.mjs with
--synthetic-paid-only, a scoped account and token in the environment and
esbuild available via NODE_PATH. Repeating it requires hosted authorization.
Never deploy successor-probe.mjs or its synthetic bindings to production.
It accepts authenticated test commands, bypasses real provider calls and
uses the internal verified-event interface with synthetic payloads.

Both runs removed three D1 databases and two Workers each. Final rehearsal
fp-sim-3e2d7f0a253c49b5 verified all 28 tables, indexes, triggers, 84 guards,
foreign keys, no active leases or sessions, owner, legacy fence, archived
workspace, reconstructed core, classifications and history. Synthetic hashes
only, never use these as production approvals.

- Combined 7607589b528229409f757bfce9cc628d5a24ea6c5e36d3cb150f35b8a803e4d9
- Schema 473700bb445381d61e2716a2582e2e71aa3ce85ab37112aba049ac599816248f

An inbox test signal proved a prepared operation spanned successor guard
release. Old SQL, background sync, webhook and replay writes were blocked.
Targeted balance change advanced 163 to 164 without changing cached balance.
Four distinct fingerprints yielded four receipts and job generation five
from one. A guarded re-read recovered 164 and 58 history events. A separate
local test covers additional history and a missing sequence.

## Production authorization boundary

No production adapter runs automatically. Use capture(read) on the designated
primary only under freeze. Independently verify the exact production catalog,
approved source UUID, owner, revision, aggregate, core and archive hashes.
Pin these as expected, including schemaHash and destination. Verify the
destination UUID at the API boundary for every write. Pass restore only a
fresh unbound destination with read, append and flush methods. Use the
bounded batches from the rehearsal. Recheck the source independently after
copy. Preserve encrypted recovery evidence for the migrated authority.
If interrupted, leave source held. Validate a complete copy again or
quarantine a partial copy. Never truncate a target or retry into it.

Before deployment verify exclusive UUID bindings, no competing routes,
secret custody, unchanged inbox, maintenance flags and new client header.
Before a release obtain separate authorization. A failed late direct
delivery to the old held handler returns 503. Reconcile retries against
receipts, jobs and provider records. A retry is not guaranteed. Resolve
external exposure through confirmed provider drain or revocation of old
provider credentials with separately approved successor credentials and
reconciliation of already accepted operations. Include item removals,
token exchanges, link changes, sync cursors and balance usage. Do not
rotate shared credentials without assessing all affected environments.

After any new write, re-establish a guarded successor before recovery,
retain both databases and the inbox, and verify current receipts, audit,
bank data and jobs. reconstruct returns a financial export for inspection,
not a database replacement. Never use the archived revision as current
authority after divergence.
