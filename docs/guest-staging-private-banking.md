# Full Guest Staging private banking

The public guest workspace stays on the existing **Full Guest Staging Static
Site**. The owner uses `/private-banking` on a separate **Render Docker Web
Service**. Leave the Static Site and public Production service as they are.
In the instructions below, `PRIVATE_BANKING_ORIGIN` means the new Web Service's
exact HTTPS origin, with no path or trailing slash. Supabase issues the owner's
sign-in tokens. A dedicated Cloudflare Worker verifies the signed token, owner
UUID, and MFA assurance level. Financial records live in a dedicated D1
database. Render serves the frontend and public configuration.

## 1. Set up Supabase Auth

1. In the existing **FlowPay Staging** Supabase project, open **Authentication
   → Users → Add user → Create new user**. Use a separate email address you
   control and a unique password from a password manager. Confirm the address
   after verifying ownership. Use this account only on the dedicated private
   banking Web Service. Record its UUID for `BANKING_OWNER_ID` and the existing
   staging tester UUID for `BANKING_STAGING_USER_ID`. They must be different.
2. Confirm email/password sign-in, TOTP enrollment and verification, and an
   asymmetric JWT signing key such as ES256. Its public key should appear at
   `/auth/v1/.well-known/jwks.json`. Preserve the shared project's Site URL,
   existing redirects, providers, and sign-up settings. Plaid's callback is
   configured separately.
3. After deployment authorization, apply only
   `supabase/migrations/20261212005510_flowpay_banking_session_check.sql` in
   the **FlowPay Staging** SQL Editor. The Worker calls this boolean function
   with the owner's bearer token and the Staging publishable key. The function
   checks only the caller's own Auth session and verified TOTP enrollment.
   No Supabase financial tables, service-role key, or new project are needed.

[Supabase MFA setup](https://supabase.com/docs/guides/auth/auth-mfa/totp) · [Supabase JWT signing keys](https://supabase.com/docs/guides/auth/signing-keys)

## 2. Initialize Cloudflare D1 and deploy the private Worker

Run these commands from the repository root in the staging Cloudflare account.

```powershell
# Run this only if the dedicated D1 database does not already exist.
npx wrangler d1 create flowpay-full-guest-staging-banking
# Run this copy only if the local configuration does not already exist.
Copy-Item cloudflare/wrangler.private-banking.example.toml cloudflare/wrangler.private-banking.local.toml
```

Set these values in the ignored local Wrangler file. Keep the secrets in
Cloudflare's secret bindings. Run the six SQL files in order once on a fresh
database. For the existing private database, follow section 5.

| Worker setting | Value |
| --- | --- |
| `BANKING_DB` | Dedicated private-banking D1 database name and ID |
| `BANKING_FRONTEND_ORIGIN` | `PRIVATE_BANKING_ORIGIN` |
| `SUPABASE_URL` | Existing FlowPay Staging project's HTTPS origin |
| `BANKING_SUPABASE_PUBLISHABLE_KEY` | Same FlowPay Staging publishable key as the private frontend |
| `PLAID_REDIRECT_URI` | `PRIVATE_BANKING_ORIGIN` plus `/private-banking` |
| `PLAID_WEBHOOK_URL` | Private Worker HTTPS origin plus `/plaid-webhook` |
| `PLAID_ENV` | `production` |
| `ENABLE_PRODUCTION_BANKING` | `false` |
| `ENABLE_LIVE_BALANCE` | `false` |
| `ENABLE_FINANCE_RECORD_STORAGE` | `false` |
| `ENABLE_PRIVATE_ATTACHMENTS` | `false` |
| `LIVE_BALANCE_ITEM_MONTHLY_LIMIT` | `2` |
| `LIVE_BALANCE_GLOBAL_MONTHLY_LIMIT` | `5` |
| `LIVE_BALANCE_COOLDOWN_SECONDS` | `3600` |

```powershell
$cfg = 'cloudflare/wrangler.private-banking.local.toml'
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/production-banking-schema.sql
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/migrations/0001_webhook_receipts.sql
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/migrations/0002_webhook_sync_jobs.sql
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/migrations/0003_sync_reconnect_state.sql
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/migrations/0004_private_banking_access.sql
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/migrations/0005_private_record_storage.sql
npx wrangler deploy --config $cfg
```

Enter these values at the interactive prompts or in the dedicated Worker's
**Settings → Variables and Secrets**. The encryption key must be unique to this
Worker and backed up in your secret manager. Generate 32 random bytes as 64 hex
characters through your secret manager. Keep the key for as long as any Items
remain connected.

```powershell
npx wrangler secret put BANKING_OWNER_ID --config $cfg
npx wrangler secret put BANKING_STAGING_USER_ID --config $cfg
npx wrangler secret put TOKEN_ENCRYPTION_KEY --config $cfg
npx wrangler secret put PLAID_CLIENT_ID --config $cfg
npx wrangler secret put PLAID_SECRET --config $cfg
```

Use the Production Plaid credentials. The Worker always uses
`https://production.plaid.com` for this mode. Its scheduled trigger drains
existing webhook or retry jobs. An empty queue makes zero Plaid requests.
Keep this Worker and its D1 binding separate from both existing banking Workers.

[Cloudflare Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/) · [D1 initialization commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/)

### Record-storage release packaging

The reviewed candidate source is `fafffb9` on
`fix/verified-workspace-save-banking`. The Private Banking frontend build uses
the repository Docker build, `scripts/private-banking.js`, and
`scripts/private-banking-model.js`. The private Worker build uses
`cloudflare/production-banking-worker.mjs`. The exact `0005` migration is the
packaged copy of the local schema and legacy-fence SQL used by the completed
synthetic hosted recovery rehearsal. It is additive and does not activate
record storage.

The candidate deployment must keep `ENABLE_FINANCE_RECORD_STORAGE=false` and
`ENABLE_PRIVATE_ATTACHMENTS=false`. Keep `ENABLE_PRODUCTION_BANKING=false` and
`ENABLE_LIVE_BALANCE=false` until separately authorized. Apply `0005` before
the compatible Worker and frontend deployment. Verify disabled-mode behavior,
owner MFA, tenant isolation, and the existing legacy workspace before any
activation. The dedicated private D1 binding is `BANKING_DB`; never point the
candidate config at a public or unrelated database.

The owner approval boundary is:

1. Preserve an encrypted owner-approved backup and verify restoration and
   checksums in isolation.
2. Apply `0005` with both storage opt-ins disabled.
3. Deploy the compatible Worker and private frontend candidate, verify
   disabled-mode behavior and authentication, and record the live commit and
   deploy ID.
4. With separate owner approval, quiesce writes and run the reviewed fenced
   cutover. Verify source revision, record counts, signed financial totals,
   audit events, deletions, and import replay.
5. Enable `ENABLE_FINANCE_RECORD_STORAGE=true` only after those checks.
6. Verify stale and old-client write rejection, reload, and owner-only access.

Before the first targeted write, rollback can use the reviewed
`rollbackBeforeWrites` path. After any targeted write, recovery must export the
residual workspace and forward-recover the scoped record and revision stores
together. Never restore a stale legacy snapshot over confirmed new activity.
Keep `ENABLE_PRIVATE_ATTACHMENTS=false`; object conversion and cleanup remain
out of scope.

### Phase 1 deployment status

The owner confirmed Private Banking frontend commit `5a142ad` on
`flowpay-private-banking-staging`. The compatible Worker deployment is
`84c276ae-b5d0-4633-8600-5e9a69b9911f`, version
`ee077092-be83-4d2e-9ceb-badc0f903e97`, from source candidate `fafffb9`.
The Worker remains bound to D1 database
`flowpay-full-guest-staging-banking` (`2541d171-bfaf-4094-b7d0-13490a778b5c`)
and retains `ENABLE_PRODUCTION_BANKING=true`,
`ENABLE_LIVE_BALANCE=false`, `ENABLE_FINANCE_RECORD_STORAGE=false`,
`ENABLE_PRIVATE_ATTACHMENTS=false`, and the existing self-service approval
setting. The live frontend deploy ID remains an owner-recorded value; the
repository does not contain a reliable live Render deploy identifier.

The current non-mutating database check found migrations `0001` through
`0005` present and source revision 155. Revision 155 is a checkpoint, not a
Phase 2 authorization. Recheck the authoritative revision immediately before
cutover and refresh the encrypted backup if it changed.

The encrypted production backup remains recoverable at the owner-controlled
session-state path recorded in the Phase 1 report. Its plain export checksum
is `3fcab8955262b1b6e7bcf2f99aab57e93e8ac55efe96b4f2fd31e7978df7d7c0`.
The certificate private key remains in the current Windows user certificate
store. The isolated restore passed integrity and restored revision 155.

### Phase 2 preparation

Do not execute the owner-data cutover. The following is the controlled
preparation sequence:

1. Verify the live frontend commit, Worker deployment/version, D1 database,
   migration state and feature flags.
2. With separate owner authorization, quiesce writes and create a fresh
   encrypted export. Preserve the exact source bytes, checksum, source
   revision and creation timestamp. Restore it into an isolated database before
   proceeding.
3. Run the reviewed `stageMigration` entry point with `requireFence=true` for
   the exact source bytes and current revision. Verify the source digest,
   record count, history count and exact archived event bytes.
4. Run `freezeLegacy` for that exact revision. It installs the legacy fence and
   seeds the residual workspace in one transaction.
5. Verify that old `user_data` writes are rejected, the residual revision
   matches the frozen source, and all financial totals, deletions and import
   replay are unchanged.
6. Before the first targeted write, `rollbackBeforeWrites` can remove the
   staged target and restore legacy-write availability. After any targeted
   write, require reviewed reconciliation and use `buildRecoverySnapshot` to
   export the residual workspace plus current correction and rule history.
7. Enable `ENABLE_FINANCE_RECORD_STORAGE=true` only after every verification
   gate passes. Keep `ENABLE_PRIVATE_ATTACHMENTS=false`.
8. Verify stale and old-client write rejection, reload, owner-only access and
   recovery. Keep the immutable backup and compatible forward-recovery path.

The current D1 insight check reported 16,149 rows read and 24 rows written
over the one-day window. The database was 0.81 MB after migration. The
reviewed migration performed 19 queries, 14 reads and 32 writes. These values
remain below the published Workers Free limits for database count, storage,
daily reads and daily writes. The Phase 2 cutover must still be measured
against the exact source size and record count before activation.

### Owner-controlled production cutover runner

The checked-in runner is `cloudflare/scripts/production-cutover-runner.mjs`.
It is an explicitly invoked local administrative CLI. It is not a public
endpoint and does not contain a permanent authentication bypass. It invokes
the existing `stageMigration`, `freezeLegacy`, `rollbackBeforeWrites`,
`buildRecoverySnapshot`, `readCoreWorkspace`, and finance verification
functions through a Wrangler D1 adapter.

The runner requires exact database, owner, environment, workspace and schema
confirmation. It requires the encrypted backup path, plain-export SHA-256,
and expected source revision. It uses the owner-controlled current Windows
certificate store for CMS backup decryption and recovery encryption.

Run preflight only first:

```powershell
node cloudflare/scripts/production-cutover-runner.mjs `
  --phase preflight --dry-run `
  --config cloudflare/wrangler.private-banking.local.toml `
  --database flowpay-full-guest-staging-banking `
  --confirm-database flowpay-full-guest-staging-banking `
  --owner <OWNER_UUID> --confirm-owner <OWNER_UUID> `
  --workspace private-banking `
  --environment production-banking --schema 0005 `
  --backup <ENCRYPTED_BACKUP_PATH> `
  --backup-sha256 <PLAIN_EXPORT_SHA256> `
  --source-revision <CURRENT_AUTHORITATIVE_REVISION>
```

Only after every preflight gate passes and the owner separately approves
cutover, run the exact same command with `--phase cutover --execute`. The
runner stages the migration, verifies exact source bytes and the source
digest, installs the legacy fence and residual workspace, and verifies
workspace, finance, rule and history equivalence. It does not activate
`ENABLE_FINANCE_RECORD_STORAGE`.

Rollback before the first targeted write:

```powershell
node cloudflare/scripts/production-cutover-runner.mjs `
  --phase rollback --execute <THE SAME EXACT CONFIG, DATABASE, OWNER, BACKUP AND REVISION ARGUMENTS>
```

Forward recovery after targeted writes:

```powershell
node cloudflare/scripts/production-cutover-runner.mjs `
  --phase recover `
  --config cloudflare/wrangler.private-banking.local.toml `
  --database flowpay-full-guest-staging-banking `
  --confirm-database flowpay-full-guest-staging-banking `
  --owner <OWNER_UUID> --confirm-owner <OWNER_UUID> `
  --workspace private-banking `
  --environment production-banking --schema 0005 `
  --backup <ENCRYPTED_BACKUP_PATH> `
  --backup-sha256 <PLAIN_EXPORT_SHA256> `
  --source-revision <CURRENT_AUTHORITATIVE_REVISION> `
  --recovery-output <ENCRYPTED_RECOVERY_PATH> `
  --certificate-thumbprint <OWNER_CERTIFICATE_THUMBPRINT>
```

The runner reports only sanitized fingerprints, counts, revisions and status.
It never prints source JSON, financial record contents or credentials.
Synthetic tests use `--local --allow-synthetic` and a local Wrangler config;
those options are rejected for production execution.

## 3. Configure Plaid

1. In the Plaid Dashboard's Production configuration, confirm Transactions
   and Balance access and verify your Pay As You Go rates and any credits.
2. Under **Build → API → Allowed Redirect URIs**, add
   `https://<private-banking-web-service-host>/private-banking` exactly. Complete the
   Production Link customization and Data Transparency Messaging use case in
   the same Plaid project. Enable account selection for the Link customization.
3. The Worker supplies the webhook URL when it creates Link tokens. Use
   `https://<private-worker-host>/plaid-webhook`. The Worker checks Plaid's signing
   key, signature, freshness, and SHA-256 of the original request body.

[Plaid OAuth setup](https://plaid.com/docs/link/oauth/) · [Plaid launch checklist](https://plaid.com/docs/launch-checklist/) · [Webhook verification](https://plaid.com/docs/api/webhooks/webhook-verification/)

## 4. Configure Render and verify the disabled deployment

Use **New → Web Service** for the dedicated private-banking frontend. Select
the repository and the reviewed `feature/guest-private-banking` commit, use the
**Docker** runtime with repository-root context and `./Dockerfile`, and use
the Dockerfile's default start command. Set **Auto-Deploy** to **Off** and
**Health Check Path** to `/healthz`. Use Render's injected `PORT` (normally
`10000`). Use a Free instance if one is available for this staging service.
The service needs no persistent disk. If an existing Web Service
has been reserved for private banking, confirm its URL and configure only
that service.

| Render variable | Value |
| --- | --- |
| `FLOWPAY_FULL_GUEST_STAGING` | `true` |
| `FLOWPAY_BANKING_ORIGIN` | `PRIVATE_BANKING_ORIGIN`, equal to `BANKING_FRONTEND_ORIGIN` |
| `FLOWPAY_BANKING_API` | Private Worker origin without `/plaid-webhook` |
| `FLOWPAY_BANKING_SUPABASE_URL` | Same project URL as Worker `SUPABASE_URL` |
| `FLOWPAY_BANKING_SUPABASE_KEY` | Staging Supabase publishable key, beginning with `sb_publishable_` |

Use the new service's assigned HTTPS origin throughout sections 1–3. When
editing an existing dedicated service, choose **Save only**, then **Manual
Deploy → Deploy a specific commit**. Verify the commit shown by Render after
the build. Complete these checks before enabling banking.

- The existing Static Site still opens the guest workspace with sample values.
- The private Web Service returns 204 at `/healthz`, serves
  `/private-banking?oauth_state_id=...` with the private page's no-store and
  CSP headers, and returns 404 for `/`, `/index.html`, `/guest-demo.html`,
  `/guest-fuel-averages.html`, and `/api`.
- A direct unauthenticated request to the Worker's `/bank-accounts` returns
  401. The owner session before MFA also returns 401. A different verified
  identity, if available in the same project, receives 403.
- The owner can sign in with MFA at `/private-banking`, save a manual balance,
  reload, and see it restored. Bank connection controls remain disabled.
- After the enrollment and approval steps in section 5, the Worker's
  `/link-token` returns 403 while the enable flag is
  false. The public guest workspace still shows no bank data.

[Render environment settings](https://render.com/docs/configure-environment-variables) · [Deploy a specific Render commit](https://render.com/docs/deploys#deploying-a-specific-commit)

Tailwind CSS is compiled and served from the Web Service. Chart.js, Font
Awesome and Supabase Auth are served as local, lockfile-pinned assets. Plaid
requires its hosted Link loader, which the page loads only to open or resume
Link while bank connections are enabled. The private fuel tool links to the
weekly EIA price reference instead of embedding a third-party ticker. Manual
prices and travel calculations remain available. [Plaid Link Web SDK and CSP](https://plaid.com/docs/link/web/)

## 5. Enroll the owner, approve one session, and test the cutoff

For the already initialized private D1 database, apply only
`0004_private_banking_access.sql` after verifying it is absent. It starts
private financial access closed. Deploy the Worker with both Plaid enable
flags false. Set `BANKING_SUPABASE_PUBLISHABLE_KEY` to the FlowPay Staging
publishable key in the ignored Wrangler config. Keep both UUIDs in Worker
secret bindings. Never use a Supabase service-role key in Render or Wrangler.

Run the following against the private `BANKING_DB` only after deployment
authorization. The first command allows the owner to enroll TOTP for ten
minutes while financial access stays closed.

```powershell
$cfg = 'cloudflare/wrangler.private-banking.local.toml'
npx wrangler d1 execute BANKING_DB --config $cfg --remote --command "UPDATE private_banking_access SET enrollment_ends_at=unixepoch()+600 WHERE id=1"
```

At the dedicated Web Service, sign in with the new banking credentials.
Enter the setup key in your authenticator and complete the TOTP challenge.
Keep a backup of the authenticator separately from the password. Close
enrollment and open access for the testing window. Both Plaid switches
remain off.

```powershell
npx wrangler d1 execute BANKING_DB --config $cfg --remote --command "UPDATE private_banking_access SET enrollment_ends_at=0,enabled=1,ends_at=unixepoch('now','+30 days') WHERE id=1"
```

Reload the private page in the same tab. After password and TOTP
verification, it displays a banking session ID. Approve only the ID you see
in your own tab. Paste UUIDs only at the prompts, never a JWT or password.

```powershell
$bankOwner = [guid]::ParseExact((Read-Host 'Banking owner UUID'),'D').ToString()
$bankSession = [guid]::ParseExact((Read-Host 'Banking session ID from your own tab'),'D').ToString()
npx wrangler d1 execute BANKING_DB --config $cfg --remote --command "INSERT INTO private_banking_sessions (owner_id,session_id,expires_at) VALUES ('$bankOwner','$bankSession',unixepoch()+43200)"
```

Select **Check session approval**. The approval applies to this session for
up to 12 hours and never extends past the trial cutoff. Test that a guest,
an existing staging user with MFA, the owner before TOTP, and an unapproved
owner session cannot load stored data. Verify that sign-out prevents another
request with the same previously issued token. Independently test revocation
of the Supabase session while its JWT is still valid. Use browser developer
tools in your own secure session and keep tokens out of logs and shell
history.

Close access immediately from a trusted Cloudflare admin session using:

```powershell
npx wrangler d1 execute BANKING_DB --config $cfg --remote --command "UPDATE private_banking_access SET enabled=0,enrollment_ends_at=0 WHERE id=1"
```

The cutoff blocks private API reads and writes and pauses Plaid webhook
processing and queued sync. It also revokes all D1 approvals. Before
reopening, verify an already authenticated tab cannot read stored data.
Reopen within the original trial window with `enabled=1` and approve a new
password-plus-TOTP session. The previously approved session stays revoked.
To revoke only one session, use:

```powershell
npx wrangler d1 execute BANKING_DB --config $cfg --remote --command "UPDATE private_banking_sessions SET revoked_at=unixepoch() WHERE owner_id='$bankOwner' AND session_id='$bankSession'"
```

### Recover without bypassing MFA

Close D1 access first and keep it closed throughout recovery. For a forgotten
password, use a trusted Supabase administrator to reset only the banking user's
password via `supabase.auth.admin.updateUserById(ownerId, {password: newPassword})`
from a trusted administrative environment, or a verified recovery flow that
completes the reset for that user. The private page does not consume recovery
links. Preserve the existing TOTP factor. Sign in again with the new password
and the existing authenticator when ready.

For a lost device, restore the protected TOTP backup. If the factor may be
compromised or no backup exists, verify the owner's identity through a
separate trusted admin channel. Revoke the banking user's existing Supabase
sessions and remove only the lost factor with
`supabase.auth.admin.mfa.deleteFactor({userId: ownerId, id: factorId})`. Supabase
signs out all active sessions when a verified factor is removed.
With financial access still closed, reopen the ten-minute enrollment window
and verify a fresh TOTP factor. Close enrollment, revoke any sessions used for
recovery, and use a fresh password and TOTP sign-in before approving a new
session. If ownership or admin integrity cannot be verified, keep access closed.

### Shared issuer risks

The ordinary Staging application can authenticate the banking-only user
if its credentials are entered there or the identity is linked to a provider
used there. Its browser origin cannot read the private page's tab storage
directly. The legacy application can retain its own bearer token and route
password recovery through the shared Site URL. Never enter banking credentials
or a TOTP code in the legacy app. The dedicated Worker rejects the configured
Staging tester UUID and requires a separately approved banking session. This
does not protect a bearer token stolen from an already approved session until
it is revoked. Staging project administrators, signing keys, recovery mailboxes,
and privileged Auth configuration remain part of the banking trust boundary.
The cutoff cannot retract previously delivered data or cancel an outbound
request Plaid already accepted.

[Supabase TOTP](https://supabase.com/docs/guides/auth/auth-mfa/totp) · [Supabase sessions](https://supabase.com/docs/guides/auth/sessions) · [Admin password update](https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid) · [Admin factor removal](https://supabase.com/docs/reference/javascript/auth-admin-deletefactor) · [Cloudflare D1 primary reads](https://developers.cloudflare.com/d1/best-practices/read-replication/)

## 6. Later, after explicit authorization, connect the owner's bank

1. After the staging checks above, change `ENABLE_PRODUCTION_BANKING` to
   `true` in the dedicated Worker config and deploy it. Keep
   `ENABLE_LIVE_BALANCE=false` for this first test.
2. Visit `https://<private-banking-web-service-host>/private-banking` in a regular browser
   tab. Sign in as the owner and enter the authenticator code.
3. Under **Bank connections**, check the permission box and select **Connect
   a bank**. In Plaid Link, select your institution, authenticate, choose the
   accounts you want to share, and finish. Checking, savings, and supported
   credit card accounts appear separately. Selecting a USD cash account for
   reconciliation makes it the budget's matching account. You can keep your
   manual balance or explicitly use a stored bank balance as a starting point.
4. Inspect **Bank transactions and reconciliation** once history arrives. Use
   **Refresh available bank data** to retrieve the latest stored Plaid balances
   and transaction updates. This asks Plaid for available data under
   Transactions. Institution updates typically arrive on their own schedule.
5. Verify the returned account names and types, a posted purchase, a scheduled
   bill or a paycheck, and a successful sync. Check the webhook receipt under
   **Plaid usage** after Plaid delivers an update. Select **Reconnect** if asked
   to sign in again. Use **Disconnect** on unused or duplicate Items and confirm
   that the connection disappears before ending the test.

## Balance estimates, operating costs and controls

- Daily Safe to Spend uses the existing budgeting engine, including bill
  reservations, pending manual deductions, essentials, savings, and the buffer.
  An imported paycheck can replace a projection after review. The original
  planned amount remains visible. Credit is excluded from cash.
- A balance observation establishes a starting point. Purchases, deposits and
  other manual changes apply immediately. Later bank balance updates are
  displayed separately so a delayed transaction and its balance cannot
  independently deduct the same money. Confirm whether an imported transaction
  is already included or should adjust the estimate. Confirm bill occurrences
  and paychecks explicitly. Undoing a decision restores its reservation or
  projection and reverses any cash effect. Changes to bank records return
  affected matches to review.
- At the rates supplied for this project, the default estimate is **$0.30 per
  connected Item per month** and **$0.00 in live requests**. One Item is $0.30
  per month, two are $0.60, before any credits or invoice adjustments. The 200
  displayed credits for each product are omitted from these estimates.
- If you later choose to test live Balance, set `ENABLE_LIVE_BALANCE=true` on
  the Worker and enable paid requests in the private **Plaid usage** section.
  Defaults are 2 requests per Item, 5 globally per UTC month and one hour
  between requests on an Item. At $0.10 per request, 5 requests add up to $0.50.
  The limits can be set using the three `LIVE_BALANCE_*` variables in the
  Wrangler template. FlowPay reserves usage before sending Plaid a request.
  A failed or ambiguous attempt still counts against the cap. Plaid's invoice
  is authoritative.
- To pause paid requests, select **Disable paid requests**. Setting
  `ENABLE_LIVE_BALANCE=false` and deploying the Worker also prevents new
  requests. An already admitted request can still finish. Disconnect unused
  Items while banking is enabled. Turning the banking feature off does not
  remove existing Items or stop associated Transactions charges.

## Verification and known limits

Local tests use signed synthetic Supabase JWTs, D1-style SQLite statements and
mocked Plaid responses. They cover the access gates, data isolation, duplicate
Items and webhook deliveries, incremental sync and pending-to-posted imports,
transaction changes, budget and reconciliation behavior, usage limits, and
Item removal. Local tests do not establish hosted D1 behavior, OAuth return
behavior for a specific institution, a real webhook delivery, or Plaid billing.

Phase 1 centers cash reconciliation on one USD depository account. Other linked
accounts are visible. Balance alignment gets explicit review when Plaid's
snapshots and transaction history disagree. Initial history requests 30 days.
An open private page checks FlowPay's stored data when it regains focus and
every two minutes while visible. Those reads never call Plaid. Private manual
edits are stored with optimistic revision checks, so simultaneous changes in a
different tab require the owner to review the conflict before reloading.
The Worker bounds each atomic transaction update to 5,000 changes. The
private budget document is limited to 500 KiB.

Access tokens are encrypted with AES-GCM. D1 contains sensitive imported
records, reconciliation history and private budgeting data. Restrict Cloudflare
administrative access, backups and exports. The frontend holds the budget in
memory and short-lived sign-in and Link state in tab-scoped session storage.
Keep the browser profile and authenticator secure.

## Files in this change

- Frontend serving and build files `server.js`, `Dockerfile`, `.dockerignore`,
  `private-banking.cjs`, `package.json`, `package-lock.json`, and
  `scripts/build-private-banking-assets.cjs`
- Owner banking interface and calculations `scripts/private-banking.js` and `scripts/private-banking-model.js`
- Worker and policy `cloudflare/production-banking-worker.mjs`, `cloudflare/staging-worker.mjs`, and `cloudflare/real-banking.mjs`
- Database and deployment configuration `cloudflare/production-banking-schema.sql`,
  `cloudflare/migrations/0005_private_record_storage.sql`,
  `cloudflare/wrangler.private-banking.example.toml`, and `.gitignore`
- Tests `cloudflare/tests/account-isolation.test.mjs`, `test/private-banking.test.js`, and `tests/server.test.js`
- Deployment and connection runbook `docs/guest-staging-private-banking.md`

## Optional owner self-service and Android installation

Self-service stays off in the template. Set BANKING_SELF_SERVICE_APPROVAL to "true" only on the dedicated private banking Worker when enabling this feature. The existing private banking access and session tables already support it. Manual approval remains available with the option off.

1. Deploy the reviewed Worker and private Render frontend. Keep the current banking and Balance settings in place.
2. Reopen the private banking page, sign in with the owner password, and complete TOTP. Select **Approve this device session**. If the last TOTP verification is more than five minutes old, enter a fresh code.
3. Verify that an ordinary Staging account, revoked session, and closed access window still deny access. A self-approved session lasts up to eight hours from the qualifying TOTP, capped by the trial cutoff.
4. In Chrome on Android, open the private banking page and choose **Install app** or **Add to Home screen**. Launch FlowPay Banking from its icon and sign in there. The installed app still requires an internet connection.

This option removes the independent database operator decision for new sessions. Someone who controls the banking owner's credentials and TOTP, or obtains a still-active recently verified owner session token, may be able to approve access. The owner-only UUID check, live Supabase session validation, session revocation, and independent emergency cutoff still apply. The installed app keeps the same per-session storage and request controls as the website.
