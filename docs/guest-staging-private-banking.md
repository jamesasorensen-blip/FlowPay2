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

1. Create a dedicated staging Supabase project for the private owner login.
   In **Authentication → Sign In / Providers**, enable email/password and turn
   off public sign-ups. In **Authentication → Users**, add and confirm the
   owner's email account. Copy its user UUID.
2. In **Authentication → Multi-Factor** enable TOTP enrollment and verification.
   Use an asymmetric JWT signing key such as ES256 and confirm its public key
   is in the project's `/auth/v1/.well-known/jwks.json`. MFA is required on every
   private banking API request. On first sign-in, the private page displays a
   setup key for the owner's authenticator.
3. Under **Authentication → URL Configuration**, set **Site URL** to
   `PRIVATE_BANKING_ORIGIN`. The current email/password sign-in does not require
   an additional Supabase redirect URL. Plaid's callback is configured in Plaid.
   Copy the project URL and publishable key. Supabase needs no financial tables,
   migrations, service-role key, or storage bucket.
   A short access-token lifetime, such as 15 minutes, limits how long an
   issued token remains usable after session revocation.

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
Cloudflare's secret bindings. Run the four SQL files in order once on a fresh
database.

| Worker setting | Value |
| --- | --- |
| `BANKING_DB` | Dedicated private-banking D1 database name and ID |
| `BANKING_FRONTEND_ORIGIN` | `PRIVATE_BANKING_ORIGIN` |
| `SUPABASE_URL` | Dedicated Supabase project's HTTPS origin |
| `PLAID_REDIRECT_URI` | `PRIVATE_BANKING_ORIGIN` plus `/private-banking` |
| `PLAID_WEBHOOK_URL` | Private Worker HTTPS origin plus `/plaid-webhook` |
| `PLAID_ENV` | `production` |
| `ENABLE_PRODUCTION_BANKING` | `false` |
| `ENABLE_LIVE_BALANCE` | `false` |
| `LIVE_BALANCE_ITEM_MONTHLY_LIMIT` | `2` |
| `LIVE_BALANCE_GLOBAL_MONTHLY_LIMIT` | `5` |
| `LIVE_BALANCE_COOLDOWN_SECONDS` | `3600` |

```powershell
$cfg = 'cloudflare/wrangler.private-banking.local.toml'
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/production-banking-schema.sql
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/migrations/0001_webhook_receipts.sql
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/migrations/0002_webhook_sync_jobs.sql
npx wrangler d1 execute BANKING_DB --config $cfg --remote --file cloudflare/migrations/0003_sync_reconnect_state.sql
npx wrangler deploy --config $cfg
```

Enter these values at the interactive prompts or in the dedicated Worker's
**Settings → Variables and Secrets**. The encryption key must be unique to this
Worker and backed up in your secret manager. Generate 32 random bytes as 64 hex
characters through your secret manager. Keep the key for as long as any Items
remain connected.

```powershell
npx wrangler secret put BANKING_OWNER_ID --config $cfg
npx wrangler secret put TOKEN_ENCRYPTION_KEY --config $cfg
npx wrangler secret put PLAID_CLIENT_ID --config $cfg
npx wrangler secret put PLAID_SECRET --config $cfg
```

Use the Production Plaid credentials. The Worker always uses
`https://production.plaid.com` for this mode. Its scheduled trigger drains
existing webhook or retry jobs. An empty queue makes zero Plaid requests.
Keep this Worker and its D1 binding separate from both existing banking Workers.

[Cloudflare Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/) · [D1 initialization commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/)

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
- As owner, the Worker's `/link-token` returns 403 while the enable flag is
  false. The public guest workspace still shows no bank data.

[Render environment settings](https://render.com/docs/configure-environment-variables) · [Deploy a specific Render commit](https://render.com/docs/deploys#deploying-a-specific-commit)

Tailwind CSS is compiled and served from the Web Service. Chart.js, Font
Awesome and Supabase Auth are served as local, lockfile-pinned assets. Plaid
requires its hosted Link loader, which the page loads only to open or resume
Link while bank connections are enabled. The private fuel tool links to the
weekly EIA price reference instead of embedding a third-party ticker. Manual
prices and travel calculations remain available. [Plaid Link Web SDK and CSP](https://plaid.com/docs/link/web/)

## 5. Later, after explicit authorization, connect the owner's bank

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
- Database and deployment configuration `cloudflare/production-banking-schema.sql`, `cloudflare/wrangler.private-banking.example.toml`, and `.gitignore`
- Tests `cloudflare/tests/account-isolation.test.mjs`, `test/private-banking.test.js`, and `tests/server.test.js`
- Deployment and connection runbook `docs/guest-staging-private-banking.md`
