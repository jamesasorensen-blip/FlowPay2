# Private workspace storage remediation

## Release status

Local candidate. Keep the currently deployed frontend and Worker in service. New history entries are smaller, but the existing full-workspace limit still blocks the tested 1,000-correction case. Existing production snapshots have not been converted. The prior [verification matrix](private-workspace-persistence-review.md) remains the baseline for workflows not retested here.

## History and migration

A correction used to copy every previous entry or rule for undo. The version 1 event stores its ID, operation, time, existing audit details and a reversible tuple for each changed record. Tuples identify a stable transaction or rule ID and carry the relevant before and after values and positions. Writer and Worker revision rules are preserved. The History UI displays 50 matching events at a time.

Conversion is explicit. Work backwards from the current state, identify changed records between adjacent active snapshots, and verify that applying each new delta backwards and forwards reproduces both states. Keep original event metadata. Retain already reversed legacy snapshots and rows with ambiguous IDs or unsupported fields, with their history indices. The legacy reader still supports those snapshots. No data is converted on load.

Before a real conversion, obtain approval, take an encrypted copy of the exact authoritative workspace and revision, record its checksum and verify recovery into an isolated workspace. Run conversion on a copy, compare current records, all supported undo states and financial outputs, and measure the full candidate payload. Review any retained entries. While the owner is signed out, publish only if the authoritative revision still matches the backup and the converted snapshot fits. Never use a stale tab cache as the source. Where conversion still exceeds capacity, retain the verified backup and migrate in bounded chunks after the record-level path exists. Do not delete history to make it fit.

Old clients cannot undo version 1 entries. Before rollout, require a rollback frontend with the dual-format reader. If a data conversion must be reversed, preserve post-conversion events, reconcile them against the verified backup in isolation, and write only against the current revision with explicit approval. Never restore over later confirmed financial edits.

## Synthetic workload

The baseline includes three modeled years of bills, paychecks, CSV records, debt and maintenance history, plus distinct tax-refund overrides and audit details. Legacy sizes are reconstructed from the original snapshot format, including nested JSON escaping. Large legacy blobs were not materialized.

| Corrections | Legacy bytes | Compact bytes | Compact history bytes | Other records and current overrides |
| ---: | ---: | ---: | ---: | ---: |
| 25 | 104,722 | 58,811 | 14,169 | 44,642 |
| 50 | 279,797 | 77,436 | 28,369 | 49,067 |
| 75 | 565,497 | 96,061 | 42,569 | 53,492 |
| 100 | 961,822 | 114,686 | 56,769 | 57,917 |
| 250 | 5,674,222 | 227,036 | 142,419 | 84,617 |
| 500 | 22,428,222 | 414,286 | 285,169 | 129,117 |
| 1,000 | 89,311,222 | 788,786 | 570,669 | 218,117 |
| 5,000 | 2,234,377,222 | 3,800,786 | 2,866,669 | 934,117 |
| 10,000 | 8,943,209,722 | 7,565,786 | 5,736,669 | 1,829,117 |

The largest tested payload that fits the existing limit is 500 corrections in this workload. The 10,000-correction case was exercised locally only. At that size local serialization took about 47 ms, extracting the latest 50 events took 0.004 ms, and one undo took about 4.1 ms. These timings exclude transport, Worker processing and browser rendering. The largest previously measured photo-heavy fixture was 580,322 bytes with six embedded images. Image size and ordinary financial records still compete for the same allowance.

## Save verification addendum

| Workflow | Change and verification scope |
| --- | --- |
| Financial Insights classifications | Version 1 correction and undo, legacy conversion, replay and active undo-chain tests. Local Preview browser tests verify failure, slow retry, server readback, navigation and reload. |
| Shared allocations and Smart rules | Existing financial tests pass with the same calculation model. Batch history regression validates exact rule and override order. Desktop and mobile Chrome now verify allocation, reimbursement and rule saves with authoritative reload. |
| CSV import and type correction | Await server confirmation. An already staged import retries the same snapshot rather than appending another batch. Local desktop and mobile browser tests verified readback of an imported fictional record. |
| Tax historical paychecks, breakdowns, freelance, expenses, estimated payments | Await server confirmation before closing or reporting success. Failed tax editor submissions retain the completion callback for retry. Local desktop and mobile browser tests verified readback of a fictional historical paycheck. The full per-editor failure and sign-in matrix remains pending. |
| Budget settings | Desktop and mobile Chrome verify emergency-buffer save, server readback and concurrent-tab revision protection. |
| Dashboard, bills, paychecks, calendar edits, bank reconciliation, debt and refunds, Money Map, Upkeep, Additional Tools, appearance and uploads | Browser matrix covers recurring bills, paychecks, debt payments, refund posting, Money Map and Upkeep. Additional authenticated-session coverage remains pending. |

The complete local suites passed, with 298 tests for Private Banking and 306 for Private Beta. The dedicated Worker template dry run passed. The Worker source is unchanged. No production workspace conversion, Worker release, hosted write, Plaid request or Tester provisioning was performed.
