# Record-level finance integration checkpoint

This checkpoint is local. Private Banking uses the authenticated Worker and its dedicated D1 binding in local integration tests. Private Beta uses the isolated SQLite-backed preview with synthetic data. The Bank Worker opt-in is ENABLE_FINANCE_RECORD_STORAGE=true. Local Beta uses FLOWPAY_PREVIEW_FINANCE_RECORDS=true. Keep these opt-ins off in deployed environments pending release review. Neither option changes Plaid flags.

## Verified workflows

- Classifications, shared-expense allocations, reimbursement associations and smart rules use targeted records. Correction history and supported undo operations use the same record API and audit events.
- Worker tests exercise expired and invalid authentication, another user's denial, revision conflicts, idempotent retries, paginated reads, undo validation and rejection of legacy writes while the opt-in is active. They use synthetic identities and make zero Plaid calls.
- Chrome at 1440 and 390 pixels exercised a classification correction with a simulated failed request, a delayed retry, the unload warning, cross-page navigation and a reload that read the saved classification from the API. Both payloads were 637 bytes at each size. The flow sent zero PUT requests to /user-data.
- Synthetic recovery tests verify that export preserves original balances and the legacy backup, incorporates post-migration corrections and rules, preserves a newer bill and does not resurrect residual deletions.
- Full suites passed with 301 Private Banking and 306 Private Beta tests. The Private Banking Worker bundle passed Wrangler dry run.

## Phase 1 deployment status

The owner confirmed the Private Banking frontend live commit `5a142ad`.
The compatible Worker deployment is
`84c276ae-b5d0-4633-8600-5e9a69b9911f`, version
`ee077092-be83-4d2e-9ceb-badc0f903e97`, from source candidate `fafffb9`.
The Worker remains bound to D1 database
`flowpay-full-guest-staging-banking` (`2541d171-bfaf-4094-b7d0-13490a778b5c`)
with `ENABLE_FINANCE_RECORD_STORAGE=false`,
`ENABLE_PRIVATE_ATTACHMENTS=false`, `ENABLE_LIVE_BALANCE=false`, and
`ENABLE_PRODUCTION_BANKING=true`.

The current non-mutating D1 check found migrations `0001` through `0005`
present and source revision 155. Revision 155 is only the latest checked
checkpoint. Recheck the authoritative revision before Phase 2.

The verified encrypted backup remains accessible and decrypts to the same
checksum. The isolated restore passed integrity and restored revision 155.
No additional production export was performed for this preparation.

## Production cutover runner

The owner-controlled administrative CLI is
`cloudflare/scripts/production-cutover-runner.mjs`. It uses the existing
`stageMigration`, `freezeLegacy`, `rollbackBeforeWrites`,
`buildRecoverySnapshot`, `readCoreWorkspace`, and finance verification
functions through a Wrangler D1 adapter. It is not a public endpoint.

The runner requires exact database, owner, environment, workspace, schema,
backup checksum and source revision confirmation. Preflight and dry-run are
non-mutating. Cutover, rollback and recovery require explicit execution
confirmation. The runner does not activate record storage or private
attachments.

Synthetic tests use the same Wrangler D1 execution path intended for
production. They cover incorrect database or owner, changed source revision,
backup mismatch, unexpected schema, interrupted migration, duplicate
execution, lost response after commit, concurrent source changes, legacy
fence failure, rollback before targeted writes and forward recovery. The
actual runner test suite passed 3/3 cases.

## Remaining verification

The browser matrix now covers classification, shared allocations, reimbursement associations, smart rules, undo, refund posting, cross-tab draft protection, concurrent editing and synthetic reauthentication with recoverable unsaved changes at 1440 and 390 pixels. Cross-environment token rejection, storage-layer fault injection and complete financial equivalence still need explicit integrated coverage. The earlier prototype benchmark remains the only 1,000 through 25,000 correction benchmark. The 637-byte classification result is a single integrated browser fixture, with no claim about bulk throughput or cost.

Manual transactions, CSV imports, bills, paychecks, credit and debt records and payments, returns and refunds, Tax Center, Money Map, Upkeep, and settings still depend on residual workspace persistence. Attachment handling remains at the local prototype stage. The export still has no application-level restore path. A complete local SQLite backup restore is verified below.

## Release gates and sequence

1. Verify the transitional fence and residual store on an isolated D1 instance before release. Package the runtime paths for each environment and rehearse using the intended deployment bundles.
2. Verify the transition using a synthetic backup and a forward restore. Freeze both writers during a consistent export and verify counts and financial totals. Validate rule ordering, pagination under concurrent changes, and behavior for historical events that lack stored undo effects.
3. Complete the per-form browser and financial accuracy matrix, integrated scale tests and attachment isolation tests. Reuse existing cost estimates until integrated measurements are available. Review private object storage requirements before provisioning anything.
4. After release approval, verify the intended environment and backup, apply reviewed migrations with the feature disabled, and deploy a compatible backend and frontend. Before activation, the owner should verify MFA and isolation. After a gated synthetic activation, verify persistence after reload, stale-client rejection and forward recovery before considering migration of real owner records.

Developer Preview must use synthetic data. Production and live Balance flags, Plaid request limits, hosted data, and infrastructure settings are outside this checkpoint.

## Transitional cutover and local restore rehearsal

The cutover now installs the existing legacy write fence and seeds a separate owner-scoped residual workspace in a single D1 batch. The residual store excludes migrated finance fields. The legacy row remains frozen for reference. The authenticated Worker reads and writes the residual store for fenced owners and requires the current finance protocol and exact residual revision for writes. A disabled opt-in returns an availability error for fenced workspaces. Keep an old Worker out of traffic after cutover because its GET route can still read the frozen copy.

The authenticated regression fixture exercises a real fence with synthetic data. A correction and undo use the record API. A residual deletion succeeds while a concurrent stale write fails. A database write failure leaves the last committed residual data readable, and a simulated seed failure rolls back the fence. Rollback to the legacy store is allowed only before either store records a new write.

A local SQLite backup was opened twice after simulated database loss. Both restores passed integrity checks and preserved the original source bytes, latest residual revision, new paycheck, updated and new bills, deleted bill, correction tombstone, rule and audit. This rehearsal uses a complete post-cutover database backup. A hosted D1 restore, interrupted restore, and attachment recovery still require separate verification.

Release remains gated. Rehearse the reviewed schema and fencing on a fresh isolated D1 database with synthetic data. Verify the backup by restoring into an isolated destination before routing any traffic. In a future approved release, apply the reviewed schema with activation disabled, deploy compatible Worker and frontend, validate authentication and backup, and schedule the gated cutover. After cutover, use a compatible Worker and restore the record and residual stores together when recovery is necessary. The owner must approve actual data access, cutover and any future attachment provisioning.

## Application-wide record storage checkpoint

Local opt-in cutover now moves manual transactions, statement rows, bills, paychecks, debt accounts and debt events, return purchases, quarterly tax payments, and Money Map and Upkeep collections into scoped rows. Other budget fields and workspace preferences each have their own keyed row. The old workspace revision row is retained as a transaction guard. Its data column is empty on the new path. GET reconstructs the existing application shape, and PUT protocol 2 submits changes with the expected workspace revision. Related records, balance changes, and the revision commit in one D1 batch. Protocol 1 is rejected after cutover.

The authenticated synthetic fixture verifies rehydration, a multi-entity write, a single-record paycheck edit, a planning asset edit, a setting edit, a stale retry, and failure-atomic writes. A synthetic SQLite backup restored scoped data, the old write fence, and audit history. The browser test exercised manual entry, a failed request, retry, and reload through the local Developer Preview API at 1440 and 390 pixels. The sample bootstrap was 7,462 bytes. The next manual transaction and its retry were 709 bytes each.

The opt-in Worker benchmark ran 25,000 actual authenticated correction requests using a local SQLite D1 adapter. At 1,000, 5,000, 10,000 and 25,000 corrections, each request was 190 bytes and issued seven prepared statements, including authorization. Mean save times were 2.09, 1.85, 2.60 and 1.72 ms. SQLite footprints were 2.90, 5.49, 8.73 and 18.45 MB. Indexed 50-event history reads were 1.52, 1.59, 2.64 and 3.63 ms. The synthetic mixed workspace included 4,500 statement records. Workspace reads took 22 to 43 ms and one local source migration took 68 ms. Invoke it with FLOWPAY_STORAGE_BENCHMARK=true and node --test --test-name-pattern='authenticated record storage benchmark' cloudflare/tests/account-isolation.test.mjs. These figures are local timings and statement counts, with no estimate of hosted service charges.

Before approving release, complete hosted-compatible schema and restore rehearsals, including interrupted recovery. The transitional schema is a local fixture and has no production migration. Full application reads currently reconstruct the workspace in one response. Reordering can update positions for multiple affected rows, CSV imports above the request cap need smaller selections, and the workspace revision can conflict across unrelated forms. Nested records such as receipts within a return purchase and balance history within a debt account remain aggregates. Embedded attachments need authenticated object persistence, reference verification, deletion coordination and recovery. Complete the desktop and mobile per-form matrix and numerical equivalence across all financial pages.

Release order once those gates pass: verify backups and restore them in isolation, review and apply the dedicated schema with activation off, deploy compatible Worker and frontend, verify the owner and cutoff, then run the authorized cutover. Check read-back totals and audit IDs and reject old-client writes before expanding availability. For recovery keep compatible code in service or restore the scoped record and revision stores together. Owner data access, activation and any object-storage provisioning require separate approval.

## Final remediation checkpoint

Resumable statement imports use a content-derived identifier and 100-row chunks. Pending chunks are private to the authenticated workspace, and the import becomes visible only after a revision-guarded commit. Matching retries reuse the same chunk and committed revision. The import does not change the workspace cash balance. The existing 5,000-row cap remains. To retry a pending import after reopening, select the same statement rows and classifications. Abandoned jobs have no expiry or cancel control yet.

Desktop and mobile Chrome at 1440 and 390 pixels loaded and confirmed 2,400 synthetic rows from a 574,913-byte CSV. Interrupting a chunk left the saved row count unchanged. Retry completed the same import and reload retrieved 2,400 rows. The largest request was 31,245 bytes. The Worker fixture also checked changed chunks, incomplete finalization, stale revisions, exact signed amounts, and repeated finalization.

Return cases, refund receipts, and debt balance history now use separate rows under their parent keys. The database rejects orphaned relationships. CSV preview and duplicate checks use indexes built from the saved data in memory. Workspace hydration still reconstructs the full financial input needed by existing cross-page models. The prior 25,000-correction benchmark is a baseline. Page-specific history retrieval and a new end-to-end loading comparison are pending.

The gated private attachment endpoint authenticates reads and writes, scopes keys to the owner, checks format and size, and rejects cross-origin or unauthorized requests. Custom logo and Upkeep image paths reuse the existing image re-encoding and save opaque references. The Worker validates referenced image objects and their purpose before accepting linked record edits. Chrome exercised the synthetic attachment client across reload. Download is demand-driven. The API excludes deletion. Existing embedded images remain readable. Bulk legacy conversion, document and receipt UI integration, safe orphan cleanup and attachment backup and restore are pending. The opt-in requires ENABLE_PRIVATE_ATTACHMENTS=true and a dedicated private BANKING_ATTACHMENTS object binding. No hosted binding has been configured.

The local Miniflare D1 binding applied the schema and fence, staged and committed an import, deleted a bill, and wrote an audit event. A Wrangler local SQL export restored into fresh isolated D1 state. A deliberately partial restore failed verification and a clean retry passed. Repeated verification preserved the deletion, cash balance, audit event, import deduplication, and legacy fence. Hosted D1 and object-storage recovery have yet to be rehearsed.

Keep deployment on hold. Before applying any production migration, finish attachment lifecycle and recovery, complete the per-form desktop and mobile browser matrix and numerical equivalence across financial pages, and review the production migration and backup artifacts. The approved sequence remains backup and isolated restore first, schema with both storage opt-ins disabled, compatible Worker and frontend, owner-only gated cutover, then read-back checks and rejection of old-client writes. Actual owner data, hosted activation, and infrastructure provisioning require separate authorization.

## Recovered browser verification

Preserved the numerical-equivalence tests from 75c4074 (Banking) and 3fe45d2 (Beta). They compare calculations after migration, deletion, and balance updates, including actual-available cash, Daily Safe to Spend, shared expenses, reimbursements, transfers, loan proceeds, refunds, debt payoff and planning reserves. These are model-level checks. Browser-displayed numerical comparisons for every page remain pending.

The recovered Playwright harness starts from synthetic D1 data and routes Chrome requests through the actual Worker handlers. Supabase signing and session responses are synthetic, and the fixture rejects external network calls. Record storage is on, both Plaid request flags are off, and the browser fixture is loopback only. The harness exercises recurring bill and paycheck forms, transaction classification, shared allocations, reimbursement associations, smart rules, correction history and undo and requires authoritative confirmation. It also verifies refund posting, debt payments, tax payments, planning and Upkeep saves, an independent return draft, concurrent editing, failed and slow retries, navigation, reload, stale-save rejection and reauthentication that restores and saves a recoverable unsaved draft. Desktop and mobile both pass in Banking and Beta. Previous local Preview checks cover CSV and private image reload. Workspace preferences and owner-performed live MFA verification still need browser coverage.

Synthetic Banking hydration with 4,500 statement rows sent an uncompressed 683,822-byte workspace response. Chrome reported readiness about 0.88 s on desktop and 0.85 s at mobile width in this run. Manual saves and retries were 662 bytes at both widths. This is a local timing sample. Workspace reads still reconstruct a complete financial input set, while debt balance history and refund receipts are authoritative child rows. No read redesign is proposed for the current scope.

The SQLite restore regression now verifies exact preservation of an existing embedded debt-logo byte string. Private attachment activation remains off for the core release. No claim is made for bulk conversion, cleanup or cross-store object restoration. The previous isolated local D1 rehearsal remains the evidence for partial restore rejection and successful fresh restore.

For a hosted rehearsal, the owner must authorize an isolated Cloudflare D1 source and a distinct empty restore target, both restricted to synthetic data, plus account-scoped permissions for running the reviewed schema, exporting only the synthetic source, and importing only into the synthetic restore target. If attachment activation is later reviewed, add an isolated private object bucket for synthetic object backup and restore. No existing banking database or bucket should be used for that rehearsal.

Release remains held. Finish the critical browser matrix and verify the reviewed schema and backup/restore on isolated hosted D1. Then obtain explicit owner approval for compatible disabled deployment, verify current behavior, separately authorize owner backup and cutover, verify totals and counts before activation, then verify old-client rejection and owner-only access. Retain the old immutable backup and a tested forward-restore path. Do not change Plaid limits or live Balance settings.

## Final local and hosted rehearsal gates

The authenticated Cloudflare account listed 3 D1 databases using 1,130,496 bytes in total. Account D1 analytics returned 14,476 rows read and 60 rows written for the current UTC usage day. The subscription endpoint returned HTTP 403, so plan and no-charge eligibility could not be confirmed. No temporary resources were created, no database contents were queried or exported, and no rehearsal costs were incurred.

Owner action for the synthetic-only rehearsal: in Cloudflare, select the intended account, open Billing > Subscriptions, and confirm its Workers plan and D1 billing status. Share the plan name and whether any D1 charges can apply, without billing details or credentials. Alternatively, make read-only subscription metadata available to the session. Refresh account usage before creating resources. Free limits checked were 10 databases, 5 GB account storage, five million rows read per day, and 100,000 rows written per day.

After no-charge eligibility is verified, name two new disposable databases with the flowpay-recovery-test- prefix and source/restore suffixes. Record their created IDs immediately. Use only a temporary Wrangler config and bind neither database to a hosted application. Apply the reviewed local schema and legacy fence to the source using wrangler d1 execute with the explicit synthetic database, --remote and --file. Exercise the synthetic migration and writes. Use wrangler d1 export with --remote and --output against the synthetic source, then wrangler d1 execute with --remote and --file against the empty synthetic target. Verify counts, totals, audit events, deletions, import replay, and legacy write rejection. Record both resource IDs, row counts and every command. Cleanup must target only the two IDs created for this run. No production operation is authorized by this sequence.

The new Chrome fixture compares legacy and record-store views with the same data and fixed date. It checks the 1,800.00 available balance, 1,525.00 initial Daily Safe to Spend, and 2,240.00 Calendar month-end. Changing the emergency buffer from 75.00 to 125.25 changes displayed Safe to Spend to 1,474.75. After a new bill and paycheck, the displayed Calendar month-end is 2,333.12. The bank cash remains 1,800.00. The fixture also checks registration of a 53.21 return purchase, 123.45 federal and 42.10 state estimated payments, and an embedded logo rendered with private attachments disabled. A disabled-binding Worker test rejects a new private image reference without changing workspace records.

Chrome exercises a real Worker 401 with a signed expired synthetic token, hides the private workspace, and reloads with a valid synthetic session. Cancelling sign-out preserves access to the current view when a stale save remains open. This models the browser and Worker expiry boundary. Live Supabase login and cross-tab draft verification remain separate.

Production remains on hold. Existing embedded media can remain on the core path. Keep private attachment opt-ins disabled and defer optional object conversion and lifecycle features. Critical remaining release verification includes hosted recovery, remaining numerical pages and form workflows, and explicit production authorization. The safe order remains verified backups and isolated restore, reviewed schema with opt-ins disabled, compatible backend and frontend, disabled-mode checks, separate owner approval and fenced migration, record count and total verification, gated activation, old-client rejection and owner verification.

Both widths also exercise the debt payment form and confirm 1.23 principal and 0.17 interest land together with a 1.97 remaining synthetic card balance. Beta Chrome verifies a Money Map goal fails visibly and saves once on retry, and that an Upkeep asset saves with a 39.95 purchase price. Money Map and Upkeep now report save success after the private persistence queue confirms it. All 296 Banking tests and 304 Beta tests passed. Worker dry run passed.

## Hosted synthetic D1 rehearsal

The owner confirmed Workers Free in Billing. A fresh preflight counted three databases, 1,130,496 bytes, and daily account usage of 14,542 reads and 60 writes. Two new UUIDs were recorded and checked against the original inventory. Only the temporary source and restore databases received SQL. Neither was bound to a Worker.

The source passed migration of the synthetic $900 starting balance, a post-cutover −$31 statement entry, import replay, deletion of a bill, one correction audit event, and legacy write rejection. A Wrangler SQL export produced 11,700 bytes with SHA-256 `4a91cc213e8863378af3a350ee27227ebfbf20d1c8d111ffe1256b48891e8475`. A deliberately partial restore failed the required schema check. A clean restore into the isolated target passed twice, including exact archived source bytes, workspace revision 3, scoped record counts, both dollar amounts, the audit event, continued absence of the deleted bill, import replay at the committed revision, and legacy write rejection. The exact local schema used by that rehearsal is now packaged as `cloudflare/migrations/0005_private_record_storage.sql` and verified against a fresh dedicated database with both storage opt-ins disabled.

Cloudflare inventory peaked at five databases. Final inventory contained the exact three original UUIDs at 1,130,496 bytes. Final account usage was 14,779 reads and 177 writes. These account totals include other activity and may lag. The rehearsal stayed within Workers Free limits, with no paid service enabled. The two temporary UUIDs were verified against the fresh inventory before deletion. The synthetic export remains available locally.

### Production sequence after separate approvals

1. Review the exact release commits, production schema and fence artifacts, production environment mapping, and rollback and recovery plan. The rehearsal used the local schema directly. A packaged production migration remains a release requirement.
2. With separate owner-data authorization, quiesce writes, preserve an owner-approved backup, and verify restoration and checksums in isolation.
3. With deployment authorization, apply the additive schema while record storage and attachments are disabled. Deploy the corresponding compatible backend and frontend and check disabled-mode behavior, owner MFA, and tenant isolation.
4. With separate cutover and activation authorization, freeze legacy writes and migrate the authorized owner scope. Verify counts, signed financial totals, audit records, deletions and import replay before opening access on the compatible release.
5. After activation, verify read-back across views, stale and legacy write rejection, and recovery. Retain the immutable backup and compatible forward-restore path. After new writes, recover the scoped record and revision stores together. Preserve Plaid and attachment settings.
