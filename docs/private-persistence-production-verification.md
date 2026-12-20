# Private Banking production persistence verification

## Result on 12/20/2026

PASS for the reported save, reload and cross-device failure. The owner completed
11 workspace checks and seven live persistence checks during financial-only
operation. No unsaved warning appeared. The temporary TEST suffix survived
desktop refresh and appeared on mobile. The restored name persisted on both.
The owner separately confirmed the manual balance update.

This supersedes the legacy storage assessment in
[the original review](private-workspace-persistence-review.md) for the verified
Private Banking release. It does not certify every form or authorize banking.

## Failure and remediation

The old save replaced the entire user_data document. The archived 507,532-byte
workspace had only 4,468 bytes left under the 512,000-byte data ceiling.
Classification and undo history could exhaust that headroom. A separate
512 KiB request limit applied. Some forms acknowledged local changes early.
The record path sends targeted changes, checks owner and revision, batches core
writes with the revision increment and reads pages at a consistent revision.
Corrections use dedicated records, requests and events. The queue checks the
returned revision or reconciles a lost response against the expected stored
data. Individual payload limits still apply.

## Production checkpoint

- Application commit 330e59506f46cdd90619cd3d500538e91e952c07
- Worker version 4a414b0c-c341-479f-b33b-e58b00fe9b77
- Worker deployment 556fb71e-9ad3-4405-a98d-e24fc82b2abd
- Render dep-dck1q73ncjis73bhn9ig
- Frozen original 2541d171-bfaf-4094-b7d0-13490a778b5c, revision 163, 84 guards
- Authoritative successor 2966e732-12ba-4d1a-9a92-b4723a81ac78, revision 166, 73 guards
- Inbox 4999248f-e0fe-480d-b961-d1c3515670c5, hold, three pending, zero applied

The original and the pre-access successor matched across 28 tables, including
the archived source and reconstructed financial state. The independent PFX
check and in-memory CMS restore passed at revision 163. See the local transition
ledger and [release procedure](../cloudflare/FINANCIAL-ONLY.md).

## Read-only comparison after the test

The successor advanced three revisions. Activity grew from 51 to 54 entries.
The saved manual balance matched the sixth observation and its timestamp.
The other two entries identify one existing bill by its temporary and original
names. All 16 final bill rows matched the baseline byte for byte, including
identities, positions, amounts, due dates, recurrence and payment state.

Only three tables differed across the complete comparison.

- fp_core_record retained 873 rows. Only the activity, balance, manualBalanceAt
  and manualBalanceObservations fields differed. All previous observations and
  activity entries were retained.
- fp_residual_workspace changed only revision and update time.
- private_banking_sessions added one session. Previous rows were unchanged.

Both legacy fences were active. No foreign key, owner or guard discrepancy
was found. The original user_data, 58 classifications, 58 history entries,
32 archive chunks, 817 statement transactions, 108 bank transactions, three
connections, three bank accounts, 21 audit records, cursors and sync jobs
were preserved. Zero leases were active. One generation remained pending.

These are observations of stored state and owner results. Intermediate
revisions and individual HTTP responses, request sizes and retry counts
were not retained as a complete audit trail. There is no evidence of an extra
committed save. Sampled analytics cannot exclude a rejected or retried request.
Future diagnostics could retain revision and payload size without financial data.

## Recovery and remaining limits

Recover forward on the successor only. On failure, hold access, preserve the
inbox, re-establish the reviewed successor guards under authorization, capture
the current encrypted state, and reconcile financial history, sessions, jobs
and receipts before resuming. Never replace newer rows with revision 163.
The next approved backup should include the new authoritative writes.

Manual estimates remain in use. Bank information is cached. Sync, Link, live
balances, attachments and statement imports remain paused. Inspect Plaid
production logs, reconcile outstanding operations and stage an authorized
guarded replay before resuming banking. The financial-only handler does not
perform replay. Follow [the maintenance runbook](../cloudflare/PRIVATE-BANKING-MAINTENANCE.md).
