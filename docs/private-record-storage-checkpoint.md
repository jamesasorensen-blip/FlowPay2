# Local record storage checkpoint

This stage adds an isolated SQLite and local D1 schema under cloudflare/local-record-storage. It is outside the deployed migration directory. The authenticated Worker entry point and browser save queue still use the existing workspace interface. Neither hosted environment uses the new store.

## What the local stage proves

- Owner and workspace are part of every record, request, and audit key. The caller supplies a trusted identity in the tests. HTTP authentication, TOTP, and session enforcement still need to be wired to this module before release.
- Overrides and rules have stable IDs and compare-and-swap revisions. Override values retain shared allocations and reimbursement links. A single trigger-backed statement reserves the idempotency key, validates revisions, writes affected records, and appends an audit event with database-derived effects. Retrying the same request returns the original revisions. Reusing an ID with different content returns a conflict.
- A scoped sequence supports history pages of at most 50 entries. Deletions keep a revision tombstone. Local tests undo a correction using its stored effects and current revisions. A full UI undo integration and validation of a user-supplied undo target remain release requirements.
- A synthetic migration over the legacy upload limit resumes after a committed batch and verifies exact source bytes, current record values, and full audit contents. Large legacy events are archived in bounded chunks and can be retrieved by owner and sequence. Legacy balances and unrelated records remain in the source snapshot. Synthetic integration tests compare personal and cash projections using the existing finance model.
- A dedicated database rehearsal checks exact legacy source bytes and revision at cutover. The fence blocks old writes and targeted writes are gated until fencing. Rollback can unfreeze the old store before the first targeted write. After a targeted write, reviewed reconciliation is required.

## Measured workload

Run node cloudflare/local-record-storage/benchmark.mjs from the repository. The fixture includes statement rows, bills, paychecks, debt accounts, goals, Upkeep records, and synthetic attachments. The SQLite page count includes the verified source backup, copied records, history, and indexes. Media are held separately in a local R2-shaped adapter.

| Modeled years | Corrections | Legacy source bytes | SQLite bytes | Separate media bytes | Correction request bytes | Migration ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1,000 | 360,735 | 798,720 | 1,280,000 | 198 | 77 |
| 3 | 5,000 | 1,566,906 | 3,575,808 | 3,840,000 | 198 | 224 |
| 5 | 10,000 | 3,009,118 | 6,991,872 | 6,400,000 | 198 | 431 |
| 10 | 25,000 | 7,281,723 | 17,395,712 | 12,800,000 | 198 | 1,022 |

Single-record reads took 0.10 to 0.36 ms. Saves took 1.09 to 3.90 ms, 50-event reads 0.16 to 0.48 ms, and undo writes 0.51 to 0.60 ms. These are local timings. They exclude network, D1 service latency, and browser rendering. A correction issues one statement plus an idempotency read. Trigger and index writes are additional. Migration used 51 to 1,262 local batches of at most 40 statements. The local migration helper runs those batches in one process. Hosted migration needs resumable orchestration and bounded verification reads, especially for archives and large source snapshots.

## Illustrative operating costs

Assume 20 corrections per user per day, eight metered writes per correction including secondary effects, 330 read rows per day per user, and the ten-year storage fixture. These are planning assumptions and not D1 billing measurements.

| Users | Rows written/day | Rows read/day | D1 footprint | R2 footprint |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 160 | 330 | 17 MB | 13 MB |
| 2 | 320 | 660 | 35 MB | 26 MB |
| 10 | 1,600 | 3,300 | 174 MB | 128 MB |
| 100 | 16,000 | 33,000 | 1.74 GB | 1.28 GB |
| 1,000 | 160,000 | 330,000 | 17.40 GB | 12.80 GB |

A single Free D1 database is capped at 500 MB. The 100-user example requires partitioning or a different plan for that fixture. The 1,000-user example exceeds Free daily write and total storage allowances. On a paid plan at the published D1 storage rate, about 12.4 GB above the included 5 GB would cost roughly $9.30 per month for D1 storage alone. Deployment, Workers plan, retention and imports affect total cost. The 1,000-user R2 footprint would be about 3 billable GB-month above the published Standard allowance, roughly $0.06 per month at the published $0.0185 rate after its effective date. At 10 uploads and 100 reads per user per month, modeled R2 operations remain within the published allowances. Review actual account usage before provisioning. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) and [limits](https://developers.cloudflare.com/d1/platform/limits/). [R2 pricing](https://developers.cloudflare.com/r2/pricing/).

## Attachments and remaining dependencies

The local adapter stores attachment bytes separately and returns IDs. It scopes object keys to owner and workspace, checks signatures and size caps, and tests idempotent upload, read, referenced deletion refusal, and orphan candidate discovery. Signature checks do not validate an entire image or document. No live delete route is ready. Production requires safe decode/re-encode and compression, authenticated streaming, transactional references and deletion coordination, quotas, and approved retention and export rules. No real bytes were imported and no bucket was created.

Existing callers still write full-workspace records for Financial Insights, bills, paychecks, CSV rows, debt and payments, tax, Money Map, Upkeep, settings and embedded images. Bank items, accounts and synced transactions already live in their respective D1 tables. The new schema does not copy those tables.

## Workflow verification

| Workflow | Result |
| --- | --- |
| Record-level corrections, rules, shared allocations and linked reimbursements | Local SQL tests pass for isolation, stale revision, atomic failure, retry, and history. Hosted browser integration pending. |
| Legacy classification, settings, CSV and historical paycheck | Existing fictional browser harness passed at 1440 and 390 px, including failed and slow classification saves, retry, server readback and reload. It exercises the existing full-workspace API. |
| Manual balances, bills, calendar edits, paycheck forms, bank reconciliation, debt and payments, refunds, Money Map, Upkeep, other tax forms, Additional Tools and uploads | Existing automated coverage retained. Full per-form, cross-session and record-level browser verification pending. |

## Release plan

Keep both hosted releases unchanged. First wire the API to authenticated identity and MFA, define typed mutation and undo rules, integrate the browser and Preview adapter, and test real D1 bindings in an isolated Worker. Rehearse source freeze, per-entity reconciliation, rollout and rollback on fictional data. Obtain approval before any schema deployment or owner conversion. Export and encrypt the exact authoritative workspace and revision, verify checksum and recovery into an isolated database, and compare all financial totals. Activate the old-writer fence at the verified source revision and deploy a dual-format frontend. Observe error and conflict rates before expanding scope. After targeted writes, retain both stores and reconcile the audit ledger before any failback. Do not restore an old snapshot over confirmed new activity.
