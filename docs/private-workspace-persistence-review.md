# Private workspace persistence release review

## Status

Hold the rollout. Ordinary classification activity can exhaust the 500 KiB workspace limit. Several shared forms still acknowledge in-memory changes before the server confirms them. Local fixes and tests use fictional records. No hosted financial writes were made.

## Verification matrix

The shared authenticated queue serializes writes and verifies the server revision. A passing queue test does not establish that each form handles drafts, failed writes and success messages correctly.

| Workflow | Persistence mechanism | Verification and result |
| --- | --- | --- |
| Dashboard and manual balance | Budget JSON plus observation history through authenticated queue | Existing calculations and queue tests pass locally. Per-form reload and failure flow pending. |
| Bills and recurring expenses | Budget and occurrence keys | Recurrence suite passes locally. Bill form save and reload pending. |
| Paychecks and calculator settings | Shared budget state, including profiles and preferences | Paycheck and tax calculation suites pass. Hosted saves and draft protection pending. |
| Calendar | Bill and paycheck mutations use budget. Viewing and calendar layout use selection or preference state | Calendar navigation followed by refresh passed in local Preview. Calendar editing pending. |
| Bank connections and stored data | Authenticated Worker routes and dedicated D1 tables | Worker isolation tests pass with synthetic identities. Hosted owner flow pending. |
| Bank transaction reconciliation | Budget decisions bound to bank transaction identity and signature | Existing decision and sync tests pass. Browser reload and transaction replacement matrix pending. |
| Financial Insights classifications | Budget finance overrides and history | Local Chrome at 1440 and 390 px passed failed save, slow retry, authoritative readback and calendar reload. |
| Shared expense allocations and Smart rules | Budget finance overrides, rules and history | Split and rule suites pass locally. Desktop and mobile Chrome verify allocation, reimbursement and rule save, authoritative reload and retry boundaries. |
| Credit & Debt | Separate workspace record through the same queue | Existing unit tests pass. Desktop and mobile Chrome verify debt payment save and exact principal, interest and remaining balance. |
| Loan and credit card payments | Linked debt record and budget update submitted together | Existing model tests pass. Browser failure and duplicate-payment check pending. |
| Returns & Refunds | Separate workspace record, with linked budget writes where applicable | Existing model tests pass. Desktop and mobile Chrome verify purchase registration and refund posting with authoritative balance and transaction readback. |
| Tax Center and statement imports | Budget payroll, tax and CSV records | Tax and import tests pass. Desktop and mobile Chrome verify estimated-payment save and exact cents. |
| Money Map and Upkeep | Beta budget planning records and embedded photos | Beta model tests pass. Desktop and mobile Chrome verify failure, retry, save and reload. Six fictional 90 KB photos exceed workspace capacity. |
| Additional Tools | Shift and annotation workspace records | Existing tests pass. Per-form browser persistence and dirty-state checks pending. |
| User settings | Budget JSON and applicable browser preferences | Desktop and mobile Chrome verify emergency-buffer save, readback and concurrent-tab revision protection. Other preference forms remain pending. |
| Custom appearance and logo uploads | Debt appearance record with embedded image | Existing debt tests pass. Upload persistence at capacity boundary and failure recovery pending. |

## Capacity measurements

The Worker reads at most 512 KiB for the request body and caps the UTF-8 serialized data object at 500 KiB (512,000 bytes). A normal private save replaces the entire revisioned user_data document. Individual records do not have an independent write API. Bank-sync transactions are stored in bank_transactions. CSV imports, allocations, manual records, finance undo history, debt, planning records and embedded images contribute to the workspace size.

A synthetic mixed workload with 24 bills and paychecks, 12 statement rows per modeled year, three debt accounts per year and four goals and upkeep assets per year measured 17,616 bytes after one modeled year, 40,184 after three, 62,786 after five and 119,336 after ten. These are workload examples and do not predict all users' usage.

| Synthetic case | Serialized bytes |
| --- | ---: |
| One-year base, 25 corrections | 82,154 |
| One-year base, 50 corrections | 257,229 |
| One-year base, 75 corrections | 542,929 |
| One-year base, 100 corrections | 939,254 |
| Three-year base, three embedded 90 KB photos | 310,253 |
| Three-year base, six embedded 90 KB photos | 580,322 |

The measurement ran the real finance change helper with unique fictional transaction IDs and kept every audit entry. Each correction copies the complete earlier override list for undo. Cumulative history grows roughly quadratically. The save preflight keeps the edit outstanding and reports capacity exhaustion. It cannot make the record persist.

For a separately reviewed change, store each new correction's reversible delta, keep the existing history readable, and test replay and undo with old and new formats. For long-term use, plan per-owner, per-record revisioned writes, a separate paginated correction log, and isolated media storage with explicit limits. Migrate through read compatibility and verified backfill without discarding existing corrections.

## Release and rollback

Private Banking last known good frontend commit is fc330db and Render deploy dep-dchera3l550s73f42f0g. Developer Preview last known good is 4fc79f3 and deploy dep-dcher9ivcj2c73c1su8g. The backend source and schema are unchanged. No Worker promotion is required for the existing frontend patch.

After addressing the release blockers, publish only the reviewed commits to their matching feature branches. Deploy Private Banking on its dedicated Render service, confirm the live commit and health, and perform the intentional owner check. Deploy Developer Preview on its separate service and use only fictional data. Keep Auto-Deploy off. External tester provisioning and two-user hosted isolation remain a separate release gate.

If the release regresses, roll back only the affected Render service to the prior deploy listed above. Verify service health, the live revision and authentication again. A frontend rollback must leave D1 and its revisions intact. Use the Render rollback workflow documented at https://render.com/docs/rollbacks.

## Owner verification after a candidate is live

1. Open Private Banking, sign in and complete TOTP. Open Financial Insights, then Transactions.
2. Choose a correction you intend to keep. Select Preview correction and Confirm & save.
3. Wait for All changes saved. If there is an error, keep the tab open. Retry a temporary failure. For a conflict or capacity error, preserve your edits and report the status without sharing transaction details.
4. Refresh and confirm the classification in both the transaction list and editor. Open Calendar, refresh there, return to the transaction, and verify it again.
5. Sign out, sign in, complete TOTP, and check the classification and History again. Report whether any reload warned after the confirmed save.
