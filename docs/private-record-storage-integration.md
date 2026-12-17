# Record-level finance integration checkpoint

This checkpoint is local. Private Banking uses the authenticated Worker and its dedicated D1 binding in local integration tests. Private Beta uses the isolated SQLite-backed preview with synthetic data. The Bank Worker opt-in is ENABLE_FINANCE_RECORD_STORAGE=true. Local Beta uses FLOWPAY_PREVIEW_FINANCE_RECORDS=true. Keep these opt-ins off in deployed environments pending release review. Neither option changes Plaid flags.

## Verified workflows

- Classifications, shared-expense allocations, reimbursement associations and smart rules use targeted records. Correction history and supported undo operations use the same record API and audit events.
- Worker tests exercise expired and invalid authentication, another user's denial, revision conflicts, idempotent retries, paginated reads, undo validation and rejection of legacy writes while the opt-in is active. They use synthetic identities and make zero Plaid calls.
- Chrome at 1440 and 390 pixels exercised a classification correction with a simulated failed request, a delayed retry, the unload warning, cross-page navigation and a reload that read the saved classification from the API. Both payloads were 637 bytes at each size. The flow sent zero PUT requests to /user-data.
- Synthetic recovery tests verify that export preserves original balances and the legacy backup, incorporates post-migration corrections and rules, preserves a newer bill and does not resurrect residual deletions.
- Full suites passed with 293 Private Banking and 301 Private Beta tests. The Private Banking Worker bundle passed Wrangler dry run.

## Remaining verification

The browser result covers classification only. Allocation, reimbursement, smart rules and undo still require their own browser matrix, including independent drafts and reauthentication. Cross-environment token rejection, storage-layer fault injection and complete financial equivalence need explicit integrated coverage. The earlier prototype benchmark remains the only 1,000 through 25,000 correction benchmark. The 637-byte result is a single integrated browser fixture, with no claim about bulk throughput or cost.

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
