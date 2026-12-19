# Backend CPU and workspace transport verification, 12/19/2026

**NO-GO for production.** Start from `93e590d2e23f0d76b90b714b9582b484d89a84e6`. No release, production guard, backup, migration or flag change. See [earlier results](MAINTENANCE-CPU-VERIFICATION.md), [guard rehearsal](HOSTED-MAINTENANCE-REHEARSAL.md) and [maintenance instructions](PRIVATE-BANKING-MAINTENANCE.md).

## Why the earlier paths were expensive

Reviewed the 431 earlier observations by operation and isolate state. The warm legacy and core medians were 11.909 and 12.641 ms. Cold maxima were 19.731 and 24.875 ms. Targeted corrections reached 23.665 ms, signed intake 13.158, duplicates 10.913 and sync 11.779. Earlier control medians for small, raw and parsed/re-encoded documents were 0.624, 3.197 and 4.998 ms. The authenticated handler also processed the D1 result, checked the session before and after the operation and returned another JSON envelope.

Local component experiment on the 511,923-byte fixture, median of five timed loops after warm-up, milliseconds per iteration on this Windows host. These are elapsed times, sensitive to other workloads. They cannot be added to estimate Worker CPU.

| Component | Local ms |
|---|---:|
| Parse legacy | 0.877 |
| JSON encode envelope | 2.047 |
| UTF-8 encode | 0.417 |
| Parse serialized row list | 0.962 |
| Parse individual row values | 0.622 |
| Restore model and stringify nested documents | 1.217 |
| Clone 58 example history events via JSON | 0.128 |
| Import ES256 key / verify / hash 512 bytes | 0.124 / 0.288 / 0.059 |
| Parse three configuration URLs | 0.002 |

The unminified esbuild graph attributed 78,940 bytes to staging-worker and 23,063 to the shared model. Banking, attachments, import and finance are statically reachable. A dynamic import folded back into a single bundle does not establish isolation. A separate entry point per route would require validating routing, bindings and all protections independently. No extra permanent Worker was introduced. No routine success logging or whole-history clone was found in the changed server read path. Large histories already use the separate indexed 50-event API. The no-op and authentication controls from the prior run reached 0.797 and 7.788 ms cold respectively. Startup is reported separately. The provider does not give internal CPU by function. Cold variability, key import, validation, D1 and bundle execution cannot be uniquely apportioned from these samples.

## Changes and compatibility

* The private client negotiates workspace-v1 through Accept on GET /user-data. Existing clients retain the full response and its CPU risk. A previous server can return a complete response on the first request. The client adapter is needed to assemble the transfer and also handles lost-response readback. No UI, schema, planning logic or canonical save format changed.
* The legacy path reads 96,000 SQLite characters per page. The record path reads up to 128 ordered rows per candidate window and selects a prefix using a 98,304-byte estimate, always admitting the first row. The count excludes JSON escaping. Very large single fields, multibyte text and numerous wide candidates can exceed the target. The final empty record page confirms exhaustion. Offsets are scoped to a storage mode and revision. Each core batch reads metadata and rows together. A revision change gives 409. No partial state is offered to calculations or the save queue. Session generation, storage mode and feature metadata are checked while assembling. A disconnect discards the incomplete read. Reload under the current approved session after conflict. Existing separate finance read ordering is preserved. This does not establish a cross-domain snapshot across independent finance or bank sync revisions.
* Reuse the shared model for nested debt, returns, quarters and Money Map reconstruction in the private browser. Preserve stable ordering by kind, position and ID. Keep all domains together because available funds, bills, payroll, statements, balances, credit, insights, calendar, tax, Upkeep and matching depend on overlapping data. No domain is silently omitted.
* Skip the Plaid enablement preflight on local workspace and finance routes only. They never initiate Plaid operations. Keep the database marker, MFA, session verification and final primary-session check. Reuse imported JWT keys by the actual matched JWKS object, subject to the same issuer, refresh, expiry and algorithm checks. Keep the independent webhook key policy intact. Replace per-byte callback allocation during decoding and use native hex where available. Reuse serialized correction arrays and events to construct the same idempotency digest input. No change to validation, atomic triggers or revision handling.
* Webhooks still verify the original bytes, timestamp and signature, then recheck owner and consent even for duplicates. Cold misses still perform verification-key processing. Sync must decrypt and validate the connection, commit the transaction changes and cursor atomically and finalize the job. The small synthetic provider response is a lower-complexity case. Repeated provider authorization checks were retained because the access window can close mid-request. No paid feature or real Plaid call was used. Verification-key pricing remains unconfirmed.

## Hosted evidence

All six original blockers remain open on [Workers Free](https://developers.cloudflare.com/workers/platform/limits/). Warm page medians of 3.585 and 5.742 ms replace single whole-response medians of 11.909 and 12.641 ms for new clients. They measure different units of work. Cold legacy and record responses still reached 20.479 and 19.349 ms. Warm corrections used seven SQL statements versus nine earlier, and sampled cold corrections reached 16.597 ms. Cold intake, duplicates and sync reached 16.188, 13.166 and 14.245 ms. The pilot also saw 24.257 ms for intake. The new owner /me control reached 18.218 ms cold against 1.052 ms for the harness alone. This implicates the shared request path even without workspace reconstruction. Low warm medians do not certify cold compliance. One warm extended-workspace page exceeded the limit as well. The one-event replay bound remains appropriate with observed HTTP replay P95 2.251 ms and maximum 3.831 ms. Earlier ordinary maintenance denial and mode checks remain unaffected. Two cold history reads reached 9.904 and 9.999 ms. Neither has the desired margin. History is unproven for release.

Cold samples are too few to bound tails. Minimize the shared authenticated entry before further payload tuning. Compare separately compiled handlers with the same MFA, primary-session and final revocation checks, immutable request-scoped settings and provider gate. For webhook and sync, isolate verification and durable receipt processing from unrelated workspace modules. Test cold cache misses independently. Keep atomic sync cursor advancement even if a provider page is staged in smaller units. No assumption of a warm isolate or a longer key lifetime. Any new infrastructure, paid allowance or changed routing requires separate review.

The table uses milliseconds, standard medians and nearest-rank P95 from 20 samples. No operation/start group reached 100 attributable CPU observations for P99. Startup median is separate. Latencies and response body bytes use all corresponding client calls, excluding deliberate pacing. SQL and D1 row ranges come from the separate metrics probes, including individual batch statements. The probe wraps first reads with all and takes the first result. It adds overhead. Warm means a later request in the same isolate. Cold means first request in a fresh isolate. A dash means insufficient data or no probe.

Used temporary secret-protected synthetic versions of the production entry with external fetch replaced by local fixtures. Signed ES256 requests, fake sessions, synthetic connection, encrypted dummy token and one-transaction sync. The test wrapper supplies request ordinal and time and waits for scheduled work. HTTP tick timings include this wrapper. No live provider latency. The simulation selects normal mode without the inbox binding for normal routes. The inbox remains attached for maintenance requests. A setup call correctly returned 503 with missing access rows before synthetic initialization was completed. Pilot samples precede the final byte decoding and digest changes. They remain visible. Matched provider observations by unique time second and status with consistent maximum and weighted sum. Ambiguous or unavailable CPU observations count toward calls and latency only. [Matched samples](backend-cpu-samples.csv) exclude credentials, payloads and account identifiers.

| Route and start | CPU n / calls | CPU min / median / P95 / max | >10 | Startup median | Latency min / median / P95 / max | Bytes | SQL | Read | Written |
|---|---:|---|---:|---:|---|---:|---:|---:|---:|
| auth cold | 4 / 4 | 7.562 / 12.808 / - / 18.218 | 3 | 10.23 | 121.000 / 175.000 / - / 252.000 | 131 | - | - | - |
| auth warm | 20 / 20 | 2.365 / 3.310 / 5.964 / 7.765 | 0 | 0.0 | 80.000 / 100.500 / 117.000 / 122.000 | 131 | - | - | - |
| auth-metrics warm | 1 / 1 | 4.108 / 4.108 / - / 4.108 | 0 | 0.0 | 128.000 / 128.000 / - / 128.000 | 131 | 6 | 9 | 0 |
| baseline cold | 2 / 2 | 1.043 / 1.047 / - / 1.052 | 0 | 11.94 | 118.000 / 125.500 / - / 133.000 | 11 | - | - | - |
| baseline warm | 12 / 20 | 0.241 / 0.344 / - / 0.430 | 0 | 0.0 | 30.000 / 40.500 / 57.000 / 58.000 | 11 | - | - | - |
| baseline-metrics warm | 1 / 1 | 0.428 / 0.428 / - / 0.428 | 0 | 0.0 | 37.000 / 37.000 / - / 37.000 | 11 | 0 | 0 | 0 |
| closed fixture | 1 / 1 | 7.716 / 7.716 / - / 7.716 | 0 | 8.299 | 232.000 / 232.000 / - / 232.000 | 75 | - | - | - |
| drain warm | 0 / 39 | - | 0 | - | 94.000 / 113.000 / 136.000 / 155.000 | 11 | - | - | - |
| duplicate cold | 3 / 4 | 8.809 / 9.510 / - / 13.166 | 1 | 7.738 | 121.000 / 212.500 / - / 223.000 | 16 | - | - | - |
| duplicate warm | 25 / 28 | 1.588 / 2.693 / 3.853 / 4.906 | 0 | 0.0 | 77.000 / 94.500 / 112.000 / 116.000 | 16 | - | - | - |
| duplicate-metrics warm | 2 / 2 | 2.352 / 3.091 / - / 3.829 | 0 | 0.0 | 91.000 / 96.500 / - / 102.000 | 16 | 6 | 8 | 0 |
| extended warm | 43 / 45 | 2.366 / 3.775 / 6.270 / 13.018 | 1 | 0.0 | 97.000 / 110.000 / 125.000 / 299.000 | 165-35364 | - | - | - |
| extended-metrics warm | 4 / 4 | 3.039 / 3.835 / - / 5.155 | 0 | 0.0 | 106.000 / 116.000 / - / 120.000 | 34850-35364 | 9 | 975-6735 | 0 |
| half warm | 18 / 18 | 2.676 / 3.446 / - / 4.665 | 0 | 0.0 | 93.000 / 104.500 / - / 139.000 | 165-35364 | - | - | - |
| half-metrics warm | 1 / 1 | 3.849 / 3.849 / - / 3.849 | 0 | 0.0 | 95.000 / 95.000 / - / 95.000 | 34850 | 9 | 975 | 0 |
| history cold | 2 / 2 | 9.904 / 9.951 / - / 9.999 | 0 | 13.082 | 209.000 / 214.000 / - / 219.000 | 8876 | - | - | - |
| history warm | 29 / 32 | 1.886 / 2.526 / 4.322 / 4.574 | 0 | 0.0 | 74.000 / 86.500 / 117.000 / 129.000 | 8876 | - | - | - |
| history-metrics warm | 3 / 30 | 2.299 / 2.447 / - / 2.798 | 0 | 0.0 | 75.000 / 81.500 / 98.000 / 99.000 | 6455-9313 | 6 | 474-775 | 0 |
| intake cold | 3 / 3 | 9.075 / 15.816 / - / 16.188 | 2 | 8.2 | 210.000 / 251.000 / - / 282.000 | 16 | - | - | - |
| intake warm | 25 / 29 | 1.999 / 3.766 / 5.985 / 6.369 | 0 | 0.0 | 102.000 / 116.000 / 149.000 / 152.000 | 16 | - | - | - |
| intake-metrics warm | 2 / 2 | 2.801 / 3.994 / - / 5.187 | 0 | 0.0 | 114.000 / 117.500 / - / 121.000 | 16 | 6 | 8 | 3 |
| large warm | 27 / 28 | 2.539 / 3.601 / 4.960 / 5.103 | 0 | 0.0 | 92.000 / 104.500 / 120.000 / 121.000 | 165-35364 | - | - | - |
| large-metrics warm | 2 / 2 | 3.220 / 3.292 / - / 3.363 | 0 | 0.0 | 104.000 / 192.000 / - / 280.000 | 34850-35364 | 9 | 975-3407 | 0 |
| legacy cold | 2 / 2 | 14.955 / 17.717 / - / 20.479 | 2 | 12.454 | 270.000 / 296.000 / - / 322.000 | 101664 | - | - | - |
| legacy warm | 26 / 26 | 2.540 / 3.585 / 4.640 / 5.027 | 0 | 0.0 | 100.000 / 121.500 / 134.000 / 136.000 | 31991-101664 | - | - | - |
| legacy-metrics warm | 1 / 1 | 5.081 / 5.081 / - / 5.081 | 0 | 0.0 | 115.000 / 115.000 / - / 115.000 | 101664 | 7 | 74 | 0 |
| pilot duplicate cold | 1 / 1 | 9.958 / 9.958 / - / 9.958 | 0 | 8.202 | 233.000 / 233.000 / - / 233.000 | 16 | - | - | - |
| pilot duplicate warm | 21 / 21 | 1.685 / 2.416 / 3.468 / 4.307 | 0 | 0.0 | 81.000 / 98.000 / 113.000 / 114.000 | 16 | - | - | - |
| pilot duplicate-metrics warm | 2 / 2 | 2.385 / 2.641 / - / 2.898 | 0 | 0.0 | 78.000 / 94.500 / - / 111.000 | 16 | 6 | 8 | 0 |
| pilot intake cold | 2 / 2 | 13.791 / 19.024 / - / 24.257 | 2 | 13.758 | 253.000 / 332.500 / - / 412.000 | 16 | - | - | - |
| pilot intake warm | 16 / 21 | 2.959 / 3.628 / - / 5.728 | 0 | 0.0 | 106.000 / 120.000 / 147.000 / 156.000 | 16 | - | - | - |
| pilot intake-metrics warm | 1 / 2 | 5.041 / 5.041 / - / 5.041 | 0 | 0.0 | 107.000 / 115.000 / - / 123.000 | 16 | 6 | 8 | 3 |
| pilot legacy cold | 2 / 2 | 10.957 / 15.314 / - / 19.670 | 2 | 10.018 | 281.000 / 283.000 / - / 285.000 | 101664 | - | - | - |
| pilot legacy warm | 20 / 20 | 3.732 / 4.746 / 5.997 / 6.111 | 0 | 0.0 | 95.000 / 120.500 / 146.000 / 148.000 | 101664 | - | - | - |
| pilot legacy-metrics warm | 2 / 2 | 3.425 / 4.398 / - / 5.371 | 0 | 0.0 | 112.000 / 114.000 / - / 116.000 | 101664 | 7 | 74 | 0 |
| quarter warm | 9 / 9 | 2.386 / 3.508 / - / 4.646 | 0 | 0.0 | 91.000 / 110.000 / - / 124.000 | 165-34875 | - | - | - |
| quarter-metrics warm | 1 / 1 | 3.114 / 3.114 / - / 3.114 | 0 | 0.0 | 118.000 / 118.000 / - / 118.000 | 34850 | 9 | 975 | 0 |
| record cold | 2 / 2 | 13.782 / 16.566 / - / 19.349 | 2 | 9.392 | 246.000 / 301.000 / - / 356.000 | 87675 | - | - | - |
| record warm | 31 / 34 | 3.645 / 5.742 / 8.013 / 8.359 | 0 | 0.0 | 97.000 / 134.500 / 179.000 / 353.000 | 163-87675 | - | - | - |
| record-metrics warm | 1 / 2 | 8.658 / 8.658 / - / 8.658 | 0 | 0.0 | 132.000 / 135.000 / - / 138.000 | 87675 | 9 | 235 | 0 |
| replay warm | 22 / 22 | 1.167 / 1.461 / 2.251 / 3.831 | 0 | 0.0 | 95.000 / 114.500 / 153.000 / 163.000 | 11 | - | - | - |
| replay-metrics warm | 3 / 3 | 1.148 / 1.392 / - / 3.091 | 0 | 0.0 | 99.000 / 101.000 / - / 106.000 | 11 | 5 | 13 | 5 |
| save cold | 3 / 4 | 9.320 / 11.820 / - / 16.597 | 2 | 7.642 | 203.000 / 213.000 / - / 227.000 | 102 | - | - | - |
| save warm | 22 / 22 | 2.731 / 3.268 / 4.603 / 5.659 | 0 | 0.0 | 88.000 / 109.000 / 128.000 / 227.000 | 102 | - | - | - |
| save-metrics warm | 2 / 2 | 3.958 / 5.619 / - / 7.279 | 0 | 0.0 | 104.000 / 108.500 / - / 113.000 | 102 | 7 | 18 | 5 |
| small warm | 2 / 2 | 3.155 / 3.484 / - / 3.814 | 0 | 0.0 | 104.000 / 112.000 / - / 120.000 | 163-5541 | - | - | - |
| sync cold | 3 / 3 | 12.958 / 13.194 / - / 14.245 | 3 | 7.26 | 276.000 / 290.000 / - / 364.000 | 11 | - | - | - |
| sync warm | 24 / 28 | 4.471 / 5.973 / 7.673 / 8.038 | 0 | 0.0 | 172.000 / 184.000 / 200.000 / 210.000 | 11 | - | - | - |
| sync-metrics warm | 4 / 4 | 6.198 / 6.348 / - / 6.922 | 0 | 0.0 | 172.000 / 177.000 / - / 187.000 | 11 | 22 | 30 | 11 |

## Scalability and verification

Local SQLite to client assembly checked exact parity with the previous full reconstruction including cross-page ordering. The sizes were 2,993, 235,835, 496,885, 837,385 and 1,813,485 serialized bytes for 10, 1,050, 2,200, 3,700 and 8,000 transactions. These required 2, 10, 19, 31 and 64 batches. Unicode legacy boundaries, old server fallback, ownership, interrupted assembly and stale cursors were exercised. Separate migration and recovery benchmarks covered 1,000 through 25,000 corrections with bills, salary, debt and planning. At 25,000 corrections the source was 7,281,723 bytes and local database 17,428,480 bytes. An indexed history page took 0.39 ms, save 3.16 ms and undo 1.02 ms on that run. Across sizes single local saves ranged from 2.89 to 32.85 ms. No inference of hosted CPU from local timings.

Browser tests against local synthetic services used 1,440 and 390 pixel viewports. Ready times were 1,009 and 940 ms on the base run, 2,043 and 1,678 ms with 4,500 records. Targeted manual saves used 663 bytes. The complete scripts used 582 and 1,744 API requests respectively, including all reloads and interactions. Oversized legacy saves were rejected. The expanded test shows the latency cost of repeated authentication and pagination. Browser readiness includes work beyond model reconstruction.

Hosted checks retained the migrated planning fixture and varied statement volume after the original equivalence check. Additional synthetic history was seeded for read stress only. These runs check transfer order and amounts independently from the earlier exact migration check. The hosted sequence below includes instrumented pages. Latency sums omit intentional gaps and browser processing.

| Label | Transactions | Reassembled bytes | Requests | Wire body bytes | Sum of call times, ms |
|---|---:|---:|---:|---:|---:|
| small | 1 | 4,543 | 2 | 5,704 | 224 |
| quarter | 1,030 | 225,553 | 10 | 285,565 | 1,100 |
| half | 2,180 | 476,253 | 19 | 603,291 | 2,019 |
| large | 3,650 | 796,713 | 30 | 1,009,345 | 3,323 |
| extended | 6,000 | 1,309,013 | 49 | 1,658,711 | 5,603 |

This is a prototype. At 6,000 transactions the per-page probe grew from 975 to 6,735 D1 rows read. OFFSET revisits earlier rows, causing quadratic total scan growth. Each page reauthenticates and adds a network round trip. A bounded next design should seek strictly after the last (kind, position, id) using the existing ordered index in the same workspace, owner and revision. Keep cursor data out of logged URLs, authenticate the cursor, fetch one extra key to detect completion and bound individual values in bytes, including escaping. Chunk large fields with version checks. Check finance generation and core revision before publishing, restart on drift and never allow an incomplete baseline into saving. Retain the full-load fallback until old clients are retired. A revision manifest and verified deltas could reduce subsequent loads if deletions and ordering are represented and verified. This needs independent equivalence and failure testing before release.

Local regression evidence covers 338 distinct Node checks across runs. The original npm suite passed 331, including local Wrangler preflight, retries, rollback, recovery and concurrent-write failure. The follow-up set passed 333 including six new transport tests, omitting the three long runner cases and notification entry already covered. All 73 account tests passed after adding one more mid-read denial test. All 24 Python unit tests, Miniflare guard/duplicate/replay checks, both browser matrices, calendar browser test, Docker builds and Worker dry runs passed. Existing tests cover financial calculations, nested records, corrections, deletion, undo, imports, stale writes, lost responses, tenant isolation and recovery. Full data parity and the existing browser scenarios are the financial evidence. No independent visual comparison of every page at every size was performed.

The synthetic hosted migration completed in 74.891 seconds. Verified 84 guards, 63 while migrating, 84 after, then zero for authorized synthetic exit. Both delayed test updates were denied. Original table digests matched before and after. Revision 42 preserved 27 core rows, one override, one rule and 58 history events. Verified the 511,923-byte legacy document and reassembled the 499,617-byte migrated workspace with independent finance storage. After 28 correction requests and 2,500 additional stress events all 2,586 distinct history IDs were recovered across 52 pages. Replayed all 64 distinct deliveries once to 64 receipts, no pending work. Normal simulated sync finished at generation and processed generation 100 with cursor-1, one synthetic transaction of 7 and cached available balance 987.65. HTTP replay and drain use the same single-delivery handler. Drain requests were intentionally rapid, precluding individual attribution for many of them.

## Operating limits and next decision

The read-only production receipt aggregate found 23 retained deliveries from 12/12/2026 through 12/19/2026 UTC. Peak fixed UTC hour was three. That suggests ordinary retained traffic below capacity. It cannot establish maximum rolling bursts, future retries or completeness after pruning. Keep one event every five minutes. The previous four actual scheduled samples remain applicable to the unchanged replay bound. One-event cron CPU was 3.137 and 3.561 ms. No new cron was necessary.

Plan 30–60 minutes for the base window plus five minutes per queued delivery without arrivals, one extra tick, and manual review time. At three arrivals per hour, six queued items need roughly 40 minutes plus a spare tick, or 75–105 minutes including base work. Before starting, verify the rolling arrival rate and remaining access, receipt retention and Free quotas. Inspect pending count, oldest age, applied count, receipt and generation deltas each tick. If no progress in two ticks, arrival rate reaches 12/hour, error or review is pending, or clearance plus contingency exceeds remaining time, keep the barrier, investigate and escalate to the owner. Never skip events, manually accelerate production replay or expire receipts to drain faster. Follow the existing pre-write rollback and post-write forward recovery gates.

Owner-confirmed Free plan. Before creation, account usage was estimated at 2,173 requests, 92,668 rows read and 3,511 written. [D1 Free](https://developers.cloudflare.com/d1/platform/pricing/) allows five million reads and 100,000 writes per day. Workers Free allows 100,000 requests per day and 10 ms CPU per HTTP request. Observed source and inbox storage peaked at 4,911,104 and 49,152 bytes. Provider analytics before teardown estimated 395,323 and 1,141 rows read, 18,305 and 269 written respectively. The mixed HTTP P99 estimate was 16.597 ms with zero reported runtime failures. Adaptive aggregates reported 530 requests versus 563 local calls including setup. Sampling and reporting delay limit precision. Retained 455 individually matched CPU observations with no startup classification disagreement. No unmatched request is treated as passing.

Removed only the newly created Worker and two temporary databases. Checked all three for absence and verified the initial inventory digest 764e1c002968dac1e927a78113cc351eb951133c66ffca316b394ebe4eb21f81 after cleanup. Three databases, six Workers, two schedules, zero KV namespaces and zero queues. Verified unchanged production deployment and binding fingerprint. Banking remains enabled with live balance, finance record storage and private attachments disabled. No other environment was deployed or changed.

Require owner approval for follow-up architecture work and new isolated verification. Production deployment, freeze, backup, migration and activation remain separately gated.
