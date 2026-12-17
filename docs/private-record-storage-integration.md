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

Manual transactions, CSV imports, bills, paychecks, credit and debt records and payments, returns and refunds, Tax Center, Money Map, Upkeep, and settings still depend on residual workspace persistence. Attachment handling remains at the local prototype stage. Recovery currently produces an export. An authenticated restore and a failure rehearsal that verifies all records after restore are pending.

## Release gates and sequence

1. Resolve the legacy D1 freeze trigger conflict with residual workspace writes. Verify that an older frontend stays fenced even if the new feature flag is off. Package the runtime paths for each environment and rehearse using the intended deployment bundles.
2. Verify the transition using a synthetic backup and a forward restore. Freeze both writers during a consistent export and verify counts and financial totals. Validate rule ordering, pagination under concurrent changes, and behavior for historical events that lack stored undo effects.
3. Complete the per-form browser and financial accuracy matrix, integrated scale tests and attachment isolation tests. Reuse existing cost estimates until integrated measurements are available. Review private object storage requirements before provisioning anything.
4. After release approval, verify the intended environment and backup, apply reviewed migrations with the feature disabled, and deploy a compatible backend and frontend. Before activation, the owner should verify MFA and isolation. After a gated synthetic activation, verify persistence after reload, stale-client rejection and forward recovery before considering migration of real owner records.

Developer Preview must use synthetic data. Production and live Balance flags, Plaid request limits, hosted data, and infrastructure settings are outside this checkpoint.
