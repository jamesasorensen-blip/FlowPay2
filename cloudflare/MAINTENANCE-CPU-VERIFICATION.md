# Maintenance CPU verification, 12/19/2026

**Production NO-GO.** The tested replay path fits the observed Free CPU budget at one event per scheduled invocation. Other paths exceeded it, including signed intake itself on cold starts. No deployment, guard, cutover, backup or feature change was applied to production.

## Decision

The earlier [hosted exercise](HOSTED-MAINTENANCE-REHEARSAL.md) recorded 11.855 ms CPU for six events and 30.314 ms P99 across mixed requests. The mixed statistic cannot identify a route. This run used the same synthetic 511,923-byte source and the actual module entry point at base `2bbf4204af59f6e7ea9ba5fe18596ac0fef8dce8` with only the replay hot path changed. The benchmark harness and synthetic key material are excluded from the commit.

| Events per tick | Live cron CPU samples in ms | SQL statements with a backlog | Maximum completions/hour |
|---|---|---:|---:|
| 6, earlier instrumented run | 11.855 | 30 | 72 |
| 2, candidate | 3.879, 5.347 (median 4.613) | 10 | 24 |
| **1, selected** | 3.561, 3.137 (median 3.349) | 5 | 12 |

The two candidate builds differed in their compile-time replay bound. There is no user-configurable batch override. Each cron executed on the original five-minute cadence. The earlier run included a diagnostic write and D1 instrumentation, so the before/after difference cannot all be assigned to batch size. Both new cron paths used ordinary D1 bindings and external analytics. The number of scheduled samples is too small to infer a tail distribution. The HTTP tick tests below called the same scheduled handler with synthetic context and waited for completion. They supplement actual cron measurements.

Choose one delivery for the larger measured margin on repeated handler tests and the smaller maximum write set. The two-event cold HTTP tick exceeded the preferred 8 ms target. Throughput does not scale CPU linearly. Fixed startup, web crypto initialization, statement execution and wrapper work contribute in different proportions across paths.

### What changed

The previous loop could issue six ordered receipt transactions and six separate inbox checkpoints. Replay now reads only the fields needed to process the oldest pending delivery and an indexed indication that later rows exist. It avoids reading another full delivery to decide whether to finish. When the queue looks empty, a conditional SQL update still checks the queue atomically. A concurrent arrival prevents premature direct routing. With no remaining work, the transition can finish on the last event's tick. The final conditional update adds one statement.

Retained the SQL batch for ownership/consent revalidation, receipt insertion and conditional generation change. The separate inbox checkpoint is essential for recovery across databases. Reusing mutable bound statements across isolates or preclaiming several rows would complicate ordering and retry safety. The Worker already caches verification keys. No validation, key checks, session checks or error handling were removed. There is no routine per-delivery logging or JSON reserialization in replay. Verification runs before intake and replay uses the verified minimal fields. The receipt and original job state were checked across both candidate builds.

## Measurement method

Used one newly named, secret-protected Worker, two fresh D1 databases, and one temporary schedule. Verified identities and live bindings before running the workload. Separate build versions exercised cold starts. External calls were replaced at bundle time with synthetic ES256 signing-key, session and bank responses. No client data, production tokens, Supabase account or live Plaid endpoint was used. The resulting times are implementation measurements under test conditions, not guarantees of production latency. The real provider network, cache lifetime across regions and larger transaction pages were not tested.

* Primary HTTP measurements passed native D1 bindings directly. A small test shim recorded isolate request ordinal, start/end and version, and protected the fixture. A no-op route measures its baseline. Separate probes wrapped D1 to record SQL and rows. The generic shim also adds some overhead to unwrapped paths. The diagnostic routes for small, raw and JSON reads are synthetic controls, not application endpoints. They return a short field, the entire stored JSON text, or a parsed and serialized full document respectively.
* Matched Cloudflare GraphQL `workersInvocationsAdaptive` by temporary script, request start second and HTTP status. Used provider CPU in microseconds converted to milliseconds. Kept only uniquely attributable requests with consistent maximum and sum per reported request. Adaptive weights were not counted as extra samples. Excluded unmatched samples, propagation checks, bulk seeding, deliberate faults and maintenance setup from the route distributions. Cold means first request in a fresh isolate, cross-checked against provider startup attribution. Startup CPU is reported separately by Cloudflare and was not added to request CPU. No live API secrets, full URLs, request bodies or per-user identifiers are in [the sample file](maintenance-cpu-samples.csv).
* Tables use observed minimum and maximum, standard median, and nearest-rank P95 for at least 20 observations or P99 for at least 100. No route/start cohort supports a reliable P99. All CPU figures are milliseconds. Runtime failures are distinct from successful invocations above 10 ms. The latter still fail the readiness criterion. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) describe the 10 ms Free CPU budget and intermittent burst flexibility. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) describe query counting.

## HTTP results

| Operation | Start | n | Min | Median | P95 | P99 | Max | Over 10 ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Harness only | cold | 2 | 0.689 | 0.743 | - | - | 0.797 | 0 |
| Harness only | warm | 25 | 0.160 | 0.227 | 0.312 | - | 0.323 | 0 |
| Maintenance 503 | cold | 2 | 2.461 | 2.862 | - | - | 3.264 | 0 |
| Maintenance 503 | warm | 21 | 0.185 | 0.257 | 0.679 | - | 1.229 | 0 |
| Mode lookup + 503 | cold | 2 | 3.687 | 4.264 | - | - | 4.841 | 0 |
| Mode lookup + 503 | warm | 29 | 0.521 | 0.745 | 1.063 | - | 1.630 | 0 |
| Verified intake | cold | 4 | 8.373 | 10.114 | - | - | 13.158 | 2 |
| Verified intake | warm | 21 | 2.059 | 2.665 | 3.354 | - | 3.497 | 0 |
| Duplicate intake | cold | 4 | 7.639 | 9.422 | - | - | 10.913 | 2 |
| Duplicate intake | warm | 23 | 2.034 | 2.659 | 4.099 | - | 4.400 | 0 |
| Owner /me | cold | 2 | 5.886 | 6.837 | - | - | 7.788 | 0 |
| Owner /me | warm | 22 | 2.433 | 3.260 | 4.179 | - | 5.331 | 0 |
| Legacy workspace | cold | 2 | 18.073 | 18.902 | - | - | 19.731 | 2 |
| Legacy workspace | warm | 24 | 10.156 | 11.909 | 15.392 | - | 19.686 | 24 |
| Record workspace | cold | 2 | 22.321 | 23.598 | - | - | 24.875 | 2 |
| Record workspace | warm | 23 | 10.154 | 12.641 | 16.054 | - | 16.510 | 23 |
| Targeted correction | cold | 3 | 10.623 | 15.107 | - | - | 23.665 | 3 |
| Targeted correction | warm | 25 | 2.777 | 3.412 | 4.721 | - | 6.894 | 0 |
| Replay one | cold | 3 | 3.166 | 4.920 | - | - | 5.372 | 0 |
| Replay one | warm | 27 | 1.030 | 1.343 | 2.537 | - | 2.798 | 0 |
| Replay two | cold | 3 | 4.824 | 4.994 | - | - | 8.055 | 0 |
| Replay two | warm | 24 | 2.009 | 2.622 | 4.395 | - | 4.821 | 0 |
| Synthetic sync | cold | 2 | 11.015 | 11.397 | - | - | 11.779 | 2 |
| Synthetic sync | warm | 22 | 3.990 | 5.647 | 6.549 | - | 6.897 | 0 |
| 200-character read | cold | 2 | 2.752 | 2.934 | - | - | 3.117 | 0 |
| 200-character read | warm | 23 | 0.407 | 0.624 | 1.065 | - | 1.221 | 0 |
| Full raw read | cold | 2 | 4.970 | 7.065 | - | - | 9.159 | 0 |
| Full raw read | warm | 21 | 2.197 | 3.197 | 4.580 | - | 4.687 | 0 |
| Full JSON round trip | cold | 2 | 8.372 | 8.830 | - | - | 9.288 | 0 |
| Full JSON round trip | warm | 16 | 4.043 | 4.998 | - | - | 6.434 | 0 |

### D1 and instrumentation comparison

Separate wrapped requests counted SQL statements, including individual statements in a batch. Values are per invocation. Cloudflare counts a D1 batch as a single query against its invocation allowance. Counters cover application operations, excluding control-plane setup and separate job preparation. Reads vary with key caching, fixture and job state. CPU medians are descriptive, not paired differences. A dash indicates that a corresponding CPU sample was unavailable.

| Operation | Probes | SQL | Rows read | Rows written | Matched CPU n | Wrapped median ms | Unwrapped warm median ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Harness only | 5 | 0 | 0 | 0 | 3 | 0.199 | 0.227 |
| Maintenance 503 | 4 | 0 | 0 | 0 | 1 | 0.213 | 0.257 |
| Mode lookup + 503 | 4 | 1 | 1 | 0 | 3 | 0.634 | 0.745 |
| Verified intake | 6 | 6-8 | 8-10 | 3 | 6 | 2.617 | 2.665 |
| Duplicate intake | 2 | 6 | 8 | 0 | 2 | 3.787 | 2.659 |
| Owner /me | 2 | 6 | 9 | 0 | 2 | 2.891 | 3.260 |
| Legacy workspace | 2 | 9 | 76 | 0 | 2 | 14.521 | 11.909 |
| Record workspace | 7 | 12 | 108 | 0 | 6 | 14.297 | 12.641 |
| Targeted correction | 6 | 9 | 20 | 5 | 6 | 3.587 | 3.412 |
| Replay one | 9 | 5 | 13 | 5 | 9 | 1.337 | 1.343 |
| Replay two | 4 | 10 | 26 | 10 | 4 | 3.798 | 2.622 |
| Synthetic sync | 2 | 22 | 30 | 11 | 2 | 5.676 | 5.647 |
| 200-character read | 1 | 1 | 1 | 0 | 1 | 0.936 | 0.624 |
| Full raw read | 1 | 1 | 1 | 0 | 0 | - | 3.197 |
| Full JSON round trip | 1 | 1 | 1 | 0 | 1 | 4.885 | 4.998 |

### Webhook end-to-end latency in milliseconds

| Path | n | Min | Median | P95 | P99 | Max |
|---|---:|---:|---:|---:|---:|---:|
| intake cold | 4 | 299.000 | 340.500 | - | - | 388.000 |
| intake warm | 21 | 177.000 | 199.000 | 221.000 | - | 232.000 |
| duplicate cold | 4 | 291.000 | 302.500 | - | - | 327.000 |
| duplicate warm | 23 | 152.000 | 177.000 | 197.000 | - | 209.000 |

## Findings and remaining work

1. Full-workspace reads remain expensive. All matched unwrapped legacy and record-level reads exceeded 10 ms. The raw D1 and JSON controls show a size and serialization cost even before authentication. The legacy handler parses the source and serializes the response. The record handler reads and parses all core rows, restores the workspace and serializes it again. The controls isolate contributors, not an exact additive breakdown. A future change could serve bounded revision-consistent pages or sections and avoid re-encoding unchanged data, preserving the same authorization and stale-write checks. The storage architecture was not changed.
2. Cold signed deliveries, including duplicates, and cold corrections crossed 10 ms. A duplicate still needs signature and body validation, owner and consent checks and a durable receipt check. Key import and cache misses are plausible contributors. Profile smaller route-specific bundles and initialization, then retest. Do not acknowledge before durable persistence, skip authentication, or assume that warming an isolate guarantees headroom.
3. The instrumented probes can add overhead, especially to large reads. The unwrapped results independently reproduce overruns. No claim is made that the original 30.314 ms request was tied to any one endpoint.
4. Normal synthetic sync exceeded budget on both cold samples with maintenance disabled and one transaction. Warm P95 was 6.549 ms. Examine cold initialization and page size while preserving cursor atomicity.
5. An owner-approved alternative would be a higher CPU allowance on an appropriate plan. No paid plan was requested or enabled. Account-specific Plaid verification-key pricing remains unconfirmed. The existing verification-key authorization and all production gates still apply.

## Safety, capacity and cleanup

Local checks passed across 331 Node and 24 Python tests, overlapping D1 replay, migration equivalence, rollback and post-write recovery. Desktop and mobile private persistence and calendar browser checks passed. Recovery and rollback used local fixtures this round.

Hosted guard counts progressed through 84, 63, 84 and zero at synthetic exit. Legacy and late bank updates failed during migration. Migration took 74.765 seconds. Original table digests matched. Verified revision 42, 27 core records, 58 history entries, one rule, one override and cached balance 987.65.

Concurrent arrivals, duplicates and interruption between receipt commit and checkpoint preserved one effect per receipt. Transaction replay retained the locked job's retry and cursor state. Login repair stopped for review. Handoff ended with 131 applied deliveries, 131 receipts and none pending. Repeated synthetic sync reached generation 169 with one transaction and one change.

The 12 events/hour ceiling is adequate only for a backlog that fits the approved window and sustained incoming traffic well below that rate. The prior 20 retained production receipts were a snapshot, not a measured arrival rate. Synthetic tests verified processing of a queue up to 84 pending events, not the real arrival distribution. For 1, 6, 18 and 84 pending deliveries budget up to 5, 30, 90 and 420 minutes respectively with no new arrivals or stalls. Use approximately `60 × N / (12 − arrivals per hour)` minutes for a stable inflow below capacity, rounded up to five-minute ticks. Additional retries or manual review can extend this indefinitely. At or above capacity do not start. Allow 30–60 minutes of base work plus replay, an extra tick if needed, and time for approval and retirement evidence. Six queued deliveries imply a provisional 60–90 minute window before contingency. Recheck the live production arrival rate and access window under separate authorization.

Provider analytics reported 647 HTTP and 114 scheduled requests with zero runtime errors. Mixed HTTP P99 was 18.073 ms with a different request mix. The temporary schedule remained active during a session pause after drain. Only four confirmed backlog ticks count toward scheduled replay CPU. The queue remained empty at cleanup. Source and inbox respectively reported 23,368 and 7,533 rows read, 1,492 and 539 written.

Removed the temporary schedule, Worker and both synthetic databases. Verified absence and matching inventory (three D1 databases, six Workers, two schedules, zero queues and KV namespaces, digest 764e1c002968dac1e927a78113cc351eb951133c66ffca316b394ebe4eb21f81). Production deployment and bindings remained unchanged. Production banking stayed enabled with live balance, finance record storage and private attachments disabled.

Seek owner approval for further optimization and hosted validation. Keep production deployment, freeze, backup, migration and activation separately gated.
