# Staging bank-sync monitoring preparation

Status: query and local tests passed; a live read-only tester A query returned zero
jobs on 2026-11-30. A staging Worker-log monitor is enabled; the user confirmed receipt of its built-in test on 2026-11-30. Live condition detection remains unverified. This does not enable notifications or change hosted settings.

## Read-only inspection

1. Confirm the current Worker version, Sandbox setting, staging D1 binding and
   authorized tester against the local cutover runbook. Do not use production.
2. Generate a scoped query:
   `node scripts/staging-sync-health.mjs TESTER_UUID > /tmp/staging-sync-health.sql`
   (On Windows, choose a private local output path instead of `/tmp`.)
3. Run that file through the existing approved staging D1 read-only command from
   the cutover runbook. Never substitute an unrestricted production connection.
4. Record the aggregate output, observation time, Worker version and database ID.
   The output contains no connection IDs, bank names, tokens or transaction data.

The script only emits a SELECT query. It does not connect, authenticate, provision
credentials, mutate records or send alerts. Prior-owner jobs are excluded.

| Field | Meaning and response |
| --- | --- |
| pending_jobs | Generation exceeds processed generation; observe across scheduler runs. |
| reconnect_required | Item requires user sign-in; track separately from scheduler failure. |
| retry_waiting | Eligible pending jobs whose retry time is still in the future. |
| runnable_jobs | Eligible pending jobs due now without a live lease. |
| leased_jobs | Pending jobs currently leased; allow normal processing time. |
| expired_leases | Pending jobs with a nonempty expired lease token; verify reclamation. |
| max_scheduled_delay_seconds | Lateness of a positive due timestamp among runnable jobs. |
| runnable_without_due_timestamp | Runnable jobs whose due timestamp is zero; age is unknown. |

These fields are not disjoint totals. A recovered expired lease can also be runnable.
An empty queue does not prove the scheduler or webhook receiver is working.
Zero due timestamps cannot establish queue age. The current schema does not expose
an enqueue timestamp here, so use repeated observations and a controlled fixture.

## Controlled acceptance, still pending

- Confirm the live scheduler cadence and set alert thresholds from that cadence
  and a measured normal processing baseline; no universal threshold is assumed.
- In an explicitly authorized disposable staging fixture, enqueue a signed Sandbox
  webhook and verify its job completes and the aggregate pending count recovers.
- Exercise retry and expired-lease reclamation only on that fixture. Confirm other
  owners' records remain unchanged and remove the fixture after verification.
- Configure a recipient/channel separately. First send an explicitly labeled test
  event through the actual alert pipeline without causing a real service outage.
  Record event time, received time, recipient acknowledgment and resolution.
- Verify persistent runnable jobs or rising retry counts trigger that same pipeline.
  Confirm reconnect-required Items do not become generic scheduler-outage alerts.
- Record missing-webhook detection separately: no receipts may mean no bank activity,
  and this queue query alone cannot distinguish silence from broken delivery.

Do not mark monitoring operational until collection, detection, delivery and recovery
are each verified. Render frontend health is separate from Cloudflare banking health.


## Live read-only observation: 2026-11-30

At 1:42:53 PM EST (18:42:53 UTC), the authenticated Cloudflare dashboard executed
the scoped SELECT in flowpay-plaid-db-staging, database
c48b67dc-2066-4d82-b357-567541a88548. The dashboard database name and UUID matched
the staging target before execution. Scope: tester A, the restored authorized tester
according to the cutover report. Only an aggregate SELECT was submitted.

All returned counts were zero: total_jobs, pending_jobs, reconnect_required,
retry_waiting, runnable_jobs, leased_jobs, expired_leases,
runnable_without_due_timestamp. max_scheduled_delay_seconds was also zero.
The database observation timestamp was 1796064173; reported query time was 0.61 ms.

This establishes that the query runs against the hosted schema and that tester A
had no sync jobs at that observation. It does not establish successful processing
of a new webhook, alert detection, alert delivery, or sustained scheduler health.
No data, Worker settings, credentials or production resources were changed.


## Staging Worker-log email monitor: 2026-11-30

Created and read back the enabled Cloudflare monitor "FlowPay Staging — Worker errors"
(ID 4212b1e8acd34c2789f6cf3313a644b1). Persisted query-builder configuration:
Workers Logs dataset; scriptName equals flowpay-plaid-api-staging AND level equals
error; count rows >= 1 averaged over 1 minute; evaluate every minute; repeat
notification after 1 hour. The user-selected email recipient was verified in the
saved destination dialog; the address is intentionally omitted here.

Submitted the built-in Test action and confirmed the Send test notification dialog
once. The dialog closed without an observed error. The user subsequently confirmed inbox receipt on 2026-11-30. This verifies the
built-in test-notification email path, not live error detection. No real service failure was
induced, and the condition-to-alert detection path is still untested.

This monitor covers error-level Worker logs, not all HTTP 5xx responses or silent
scheduler failures. It does not execute the D1 query and cannot detect every stalled
queue. No application/Worker deployment, bank data or production settings changed.


## Recipient acknowledgment: 2026-11-30

The user confirmed that the one-time test notification arrived at the configured
recipient. Built-in test delivery: VERIFIED by recipient acknowledgment. Exact
mail delivery latency was not measured. Live Worker-error detection, recovery
notification, silent scheduler failure and D1 backlog alerts remain unverified.
No additional test email was sent for this acknowledgment.
