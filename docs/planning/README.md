# Money Map and Upkeep in Private Banking

## Local checkpoint

Both worktrees started clean with no staged edits or pending planning patch. Banking started at 9dce0a6 on fix/verified-workspace-save-banking, after the runner, preflight fix and PFX verifier. Beta stayed at 93603b1 on fix/verified-workspace-save-beta. The initial planning work came through 6a19156 and f318102. The selected Beta tree includes 96b91d6 for media and c8db104 for confirmed private saves.

The Banking build now includes the planning model, UI, navigation, styles, guest recovery validation and approved reserve calculation. The model, CSS, navigation, financial calculation, recovery validation, unit tests and licensed font files match the Beta tree. Banking formats displayed dates through guestFormatDate, repairs an invalid byte in the saving message and a broken subtraction symbol, and accounts for cases where Retry saving is unavailable. Date fields retain machine values. The native date controls retain browser presentation.

The server allowlists both WOFF2 files and Docker copies the planning sources during build and fonts into the runtime image. The ignored guest-demo.html is generated locally. No Worker, schema, storage adapter, private account UI, authentication code or environment configuration changed.

## File inventory

- scripts/guest-money-planning.txt and scripts/guest-planning-ui.txt supply the model and interaction code.
- scripts/guest-design.css, scripts/guest-navigation.txt and scripts/vendor/planning-fonts/ supply the layout, navigation, fonts and licenses.
- scripts/guest-financial-accuracy.txt and scripts/guest-recovery-core.txt handle reserve calculations and validation.
- scripts/build-guest-demo.mjs, server.js and Dockerfile build and serve the private frontend.
- test/guest-money-planning.test.js and tests/private_browser_persistence.py cover calculations and browser persistence.
- docs/planning/ contains this report and local verification evidence.

## Source parity

This compares local source snapshots. Full Guest uses the local origin/feature/full-guest-workspace reference 4c27626. Beta and its Developer Preview use 93603b1. Only Banking was run. Hosted branches, settings and current deployed versions were not queried. Banking in the table means the candidate in this commit.

| Capability | Full Guest Staging | Private Banking | Private Beta | Developer Preview |
|---|---|---|---|---|
| Workspace | Public guest | Private owner | Private beta | Protected fictional data |
| Dashboard, calendar, bills and paychecks | Yes | Yes | Yes | Yes |
| Financial insights and statement tools | Yes | Yes | Yes | Yes |
| Credit, debt, purchases, returns and taxes | Yes | Yes | Yes | Yes |
| Planning navigation | Projection and purchases | Adds Money Map and Upkeep | Both | Both |
| Money Map allocations and animated flows | Absent | Yes | Yes | Yes |
| Available, projected and what-if comparisons | No Money Map | Yes | Yes | Yes |
| Saved scenarios and savings goals | No Money Map | Yes | Yes | Yes |
| Reserve proposals, approval, release and expense matching | Absent | Yes | Yes | Yes |
| Asset inventory, prices and warranty dates | Absent | Yes | Yes | Yes |
| Maintenance timeline and usage reminders | Absent | Yes | Yes | Yes |
| Service history and provider filters | Absent | Yes | Yes | Yes |
| Manual quotes and repair versus replacement | Absent | Yes | Yes | Yes |
| Planning fonts, reduced motion and responsive controls | No planning views | Yes | Yes | Yes |
| Calendar dates in planning summaries | N/A | MM/DD/YYYY | Some ISO values | Some ISO values |
| Account connection | Guest data | Banking controls | Beta account navigation | Simulated |
| Manual and cached cash | Guest inputs | Banking balance selection | Beta balance cards | Fictional accounts |
| Persistence | Browser | Legacy with record opt-in | Dual format | Temporary adapter with record opt-in |
| Confirmed planning saves | N/A | Private save queue | Private save queue | Preview save queue |
| Asset media | N/A | Embedded JPEG with private attachments off | Embedded or gated private storage | Embedded or gated memory adapter |
| Recovery | Guest backup | Existing private recovery and revision checks | Existing private recovery and revision checks | Temporary data only |

## Verification evidence

Only synthetic data and loopback browser services were used. The browser intercepted all requests and denied external traffic. The runner tests use disposable local D1 fixtures and synthetic IDs. No production runner operation was requested or executed against a hosted database.

| Check | Result |
|---|---|
| Full npm test | [307 passed](node-results.txt), zero failed, cancelled or skipped. Includes three runner cases and the notification module smoke check |
| Production cutover runner on local fixtures | 3 passed. Unsafe preflight, interruption and retry, recovery and rollback, concurrent changes and fence failure covered |
| Final frontend verification | All 303 named test cases outside the runner passed again, plus the notification module smoke check |
| Focused date, planning and migration tests, included above | 16 passed including invalid dates, local midnight, offsets, DST, cents rounding and recovery validation |
| Build | Two matching guest builds and private assets generated. Docker daemon unavailable. Replaying both Dockerfile COPY lists in isolated directories with local dependencies produced byte-identical HTML. The packaged service returned HTTP 200 for the Banking page and both WOFF2 files. No container launch |
| Worker packaging | Two Wrangler dry runs passed with the example config and with a local production-banking=true override. No uploads or changes to live flags |
| Chrome desktop and mobile | 1440 x 1000 and 390 x 844 with local Worker and simulated authentication |
| Sidebar keyboard test | Enter opened each Planning link, heading received focus, no horizontal page overflow at either width with reduced motion |
| Planning round trips | Both modes and widths passed goal and asset creation, edits, removals, reloads, linked task, service and quote cleanup, saved scenario and reserve approval |
| Disabled attachments | A local PNG became an embedded JPEG and survived reload. No workspace attachment endpoint calls. Existing embedded logo rendered |
| Recovery and conflicts | Aborted goal save left the original goal count, retry persisted the new target. Stale tab, expired session, failed writes, lost response, idempotent replay, undo and restored local database covered |

The standard matrix made 536 local API requests. The large matrix made 404. Responses on record-mode startup contained 2,549 and 684,329 bytes respectively. The tested manual save and retry bodies were each 663 bytes at both widths and sizes. The large legacy case verifies rejection and recovery above the limit.

To repeat locally, run the two npm builds and use the loopback services described in tests/private_browser_persistence.py. Set FLOWPAY_BROWSER_SCALE=4500 for the large case. Set FLOWPAY_PLANNING_SHOTS to an output directory to capture both viewports. Use synthetic credentials and hosts only.

### Numerical checks

- The fixed 12/16/2026 browser fixture showed $1,800.00 available, $1,525.00 Safe to Spend and $2,240.00 calendar month-end before and after migration. A manual amount of $2,050.00 left the cached $1,800.00 selected until switching to manual mode.
- A $600.00 goal with $100.00 monthly contribution left $1,525.00 safe as a draft. Approval reduced it once to $1,425.00. Editing the goal to $700.00 required reapproval and restored $1,525.00. Removing it removed the reserve. Saving a scenario, $1,200.00 asset, $19.95 service and $25.00 quote did not create a cash deduction.
- A separate migration fixture matched all computed values including $2,500.00 cash, $90.40 bills, $125.00 reserves, $100.00 received refund and zero outstanding shared expense. A $100.00 balance increase raised cash, safe and projected ending cash by $100.00 each with reserves unchanged.
- The 4,500-row fixture adds $76.05 of December expenses to $17.00. Its full legacy save exceeds the existing 500 KiB limit. The UI reported the limit, the draft stayed in memory and reload confirmed no change to the authoritative scenario list. Do not close an unsaved real tab. Record mode saved planning changes on the large fixture. This test does not establish the current size of the owner's workspace.

## Screenshots

Each viewport shows the normal dock. Full-section captures hide the fixed dock during capture so it does not cover scrolled content.

| View | Desktop | Mobile |
|---|---|---|
| Money Map | [Viewport](money-map-1440-viewport.png) · [Section](money-map-1440.png) | [Viewport](money-map-390-viewport.png) · [Section](money-map-390.png) |
| Upkeep | [Viewport](upkeep-1440-viewport.png) · [Section](upkeep-1440.png) | [Viewport](upkeep-390-viewport.png) · [Section](upkeep-390.png) |

## Release recommendation

1. Keep Phase 1 in place. Wait for explicit owner approval. Verify the Banking Docker image in a Docker-enabled environment and confirm the actual legacy payload has sufficient headroom for new plans and embedded photos.
2. With approval for a frontend release, review the exact Banking commit, build its private assets and deploy only the Banking frontend. Retain the previous frontend image for rollback. Keep ENABLE_PRODUCTION_BANKING=true, ENABLE_LIVE_BALANCE=false, ENABLE_FINANCE_RECORD_STORAGE=false and ENABLE_PRIVATE_ATTACHMENTS=false. No new schema or Worker release is required for this frontend change.
3. Verify MFA, the two links, local fonts, prior balances and data read-back without initiating bank connections or sync. Use synthetic data for write checks. Roll back the frontend if needed, preserving confirmed financial changes.
4. Keep Phase 2 separate. Revision 155 predates the latest sync. Under fresh authorization, quiesce writes, recheck the authoritative revision, retain the permanent encrypted backup, create and verify a current encrypted backup and isolated restore, then repeat the non-mutating preflight. Follow the [integration runbook](../private-record-storage-integration.md) for separately approved cutover and activation. Reconcile counts, signed totals, audit and recovery before reopening writes. After targeted writes use forward recovery.
