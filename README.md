# Landscape

Property research for land buyers and agents: find parcels, see who owns them, score how likely they are to sell, generate an offer and a ready-to-send letter.

- **New Hampshire:** free. Parcels from the NH GRANIT state map, owner records from each town's Vision (VGSI) assessor card.
- **Across the U.S.:** owner, mailing address, acreage, assessed values and last sale read straight from county assessor rolls and state tax-roll feeds through Apify (528 counties in 22 states for area searches — FL, MA, CT, NJ, NY, NC, WI, MN, MT, AR statewide, plus the big metro counties — and 2,100+ counties for single-address lookups). Sold as credits (1 credit = 1 parcel record).
- **Listings:** paste any public listings page (LandWatch, Realtor.com, a brokerage search) and the app merges address + asking price into your list.

No build step. `index.html` is the app; `auth-oauth.js` builds the Google sign-in callback URLs; `api/` holds the Vercel serverless functions (`landscape`, `stripe-webhook`, `health`, `auth-native-callback`); the database is Postgres on Supabase (Neon also works), connected to the project with one click in Vercel.

```
index.html              the app (works offline for CSV/demo data)
privacy.html            public privacy policy (/privacy)
terms.html              public terms of service (/terms)
auth-oauth.js           Google / OAuth callback URLs and the owner setup hint (no secrets)
api/landscape.js        search, assessor lookups, listings, accounts, credits, Stripe, Claude assists
api/stripe-webhook.js   keeps accounts in step with Stripe: purchases, renewals, plan changes, cancellations
test/billing.test.js    the whole paid path against a real Postgres (TEST_DATABASE_URL=… npm test)
test/oauth.test.js      Google authorize URL and callback allow-list (no database)
api/health.js           connection check: database, Apify, email, Stripe, Anthropic, nationwide
api/_lib.js             shared helpers (Postgres via Supabase or Neon, sign-in codes, Stripe, Apify, plan table)
db/schema.sql           tables and functions — applied automatically on first use
mobile/                 the iPhone app (Capacitor) — see mobile/README.md
landscape-hop/          Head of Product Agent SDK bot (Grok)
landscape-cto/          CTO Agent SDK bot (Grok) — engineering execution
vercel.json
```


## Pricing (set in `api/_lib.js` → `PLANS` and `LIMITS`)

One credit is one parcel record with its owner data. The pricing screen, checkout, limits and feature gates all read the same table, so changing a number there changes it everywhere.

**One-time searches** — pay once, no subscription; these credits never expire.

| | Price | Parcels | Per parcel |
|---|---|---|---|
| Single search | $5 | 20 | $0.25 |
| Double search | $10 | 40 | $0.25 |
| Market sweep | $25 | 100 | $0.25 |

**Editions** — monthly, cancel any time; the allowance refills at each renewal and does not roll over.

| | Free | Agent Edition | Broker Edition | Investor Edition |
|---|---|---|---|---|
| Price | $0 | **$25 / month** | **$50 / month** | **$75 / month** |
| Parcel records each month | pay per search | 125 | 300 | 500 |
| Per parcel | $0.25 | $0.20 | $0.17 | $0.15 |
| Nationwide searches a day | 3 | 10 | 25 | 50 |
| Single-address owner lookups a day | 10 | 30 | 75 | 150 |
| Claude briefs / letter polishes a day | 3 | 20 | 40 | 60 |
| Full proposal pack | – | – | yes | yes |
| New Hampshire search, scoring, offers, letters | free | free | free | free |

How it behaves:

- A search reserves its credits when it starts and returns any it didn't use — the customer only pays for parcels that came back. "Preview count" is free.
- A subscriber who also buys a one-time search keeps those credits through every renewal; the monthly allowance is always spent first.
- **Upgrade** (e.g. Agent → Investor): the card is charged at once for the new edition less a credit for the unused part of the current month, a new month starts that day and the bigger allowance is filled. **Switch down**: this month's credits stay and the lower price starts at the next renewal. **Cancel** (in "Manage billing"): the edition runs to the end of the paid month, then the account is Free and keeps any one-time-search credits.
- A renewal that fails to charge does not refill; the account says so and points to "Manage billing".
- Cost side: a parcel record costs about $0.02 and a Claude assist about $0.015, so a fully used Investor month costs roughly $10 in records plus at most ~$27 in Claude.

## Setup (about 20 minutes)

### 1. Database and sign-in emails (inside Vercel)
1. **Supabase** (the database): Vercel → your project → **Integrations** → Browse Marketplace → **Supabase** → *Add Integration* → pick this Vercel project and your existing Supabase project (`landscape`). Vercel then holds `POSTGRES_URL` (Supabase's transaction pooler) and friends — nobody types the database password. Redeploy once. The tables and credit functions create themselves on the first request (`db/schema.sql`), so an empty project is fine.
   - Alternative, no integration: Supabase → Connect → copy the **Transaction pooler** URI, fill in your database password, and add it in Vercel as `SUPABASE_DB_URL` (it wins over every other database variable).
   - Neon still works: Storage → Neon sets `DATABASE_URL`. If both are connected, `SUPABASE_DB_URL` > `POSTGRES_URL` > `DATABASE_URL` decides; the Connections panel shows which one is live.
   - Supabase's pooler uses Supabase's own certificate authority. The site encrypts the connection either way; to also *verify* the certificate, download the CA from Supabase → Project Settings → Database → SSL and paste its text into Vercel as `DB_SSL_CA`. The Connections panel says "certificate verified" once it's in.
2. Vercel → **Integrations** (Marketplace) → **Resend** → add to the project. Vercel adds `RESEND_API_KEY`. Resend's free tier sends 3,000 emails a month.
   - Until you verify a domain in Resend, emails only reach your own address — fine for testing. To sign in real customers, add your domain in Resend and set `MAIL_FROM` to something like `Landscape <login@yourdomain.com>`.
   - Before Resend is connected, the owner email(s) in `OWNER_EMAILS` can still sign in: the code shows up in the app instead of an email.

### 2. Apify (nationwide records)
Sign up at apify.com (the $19/month Starter plan includes $19 of usage; the free plan's $5 is enough to test). Copy your **API token** from Settings → Integrations. The two actors the app runs bill per record to that account:

| Actor | Used for | Cost to you |
|---|---|---|
| `scrapebench/us-county-property-records-export` | "Find candidates nationwide" (area exports with filters) | $0.02 per parcel row; count previews and coverage lists are free |
| `shelvick/county-property-records` | "Refresh owner record" for a single address outside NH | $0.05 per record found; misses are free |
| `apify/web-fetch` | Listings pages that block a plain fetch | $0.0015 per page |

Every run is started with a hard spend cap (`maxTotalChargeUsd`) matching the credits reserved, so a runaway run cannot overbill you.

### 3. Vercel (hosting)
Import this repo, then add these environment variables and redeploy:

| Variable | What it is |
|---|---|
| `POSTGRES_URL` | Set automatically by the Supabase integration (or `SUPABASE_DB_URL` pasted by hand; `DATABASE_URL` if you use Neon) |
| `DB_SSL_CA` | Optional. Supabase's CA certificate text, to verify the database certificate |
| `RESEND_API_KEY` | Set automatically when you add Resend; sends the sign-in codes |
| `MAIL_FROM` | Optional. Sender for sign-in emails once your domain is verified in Resend |
| `APIFY_TOKEN` | Apify API token |
| `STRIPE_SECRET_KEY` | Stripe secret key (`sk_live_…` or `sk_test_…`) |
| `STRIPE_WEBHOOK_SECRET` | Recommended. From the webhook you create in step 4 (`whsec_…`) |
| `APP_URL` | Your app's address, used for checkout return links |
| `OWNER_EMAILS` | Your own email(s), comma separated — unlimited credits, no charge, sees the Usage & limits panel |
| `NATIONWIDE_ENABLED` | **Production only.** Must be `true` before nationwide search works on the live site. Preview deployments don't need it |
| `APIFY_MONTHLY_BUDGET_USD` | Dollar cap on records-source spend per calendar month (required in production; preview defaults to $10) |
| `APIFY_DAILY_BUDGET_USD` | Optional daily cap (default: a quarter of the monthly budget) |
| `FREE_CREDITS` | Optional. Credits a brand-new account starts with (default 0) |
| `ANTHROPIC_API_KEY` | Anthropic API key for Claude deal briefs and letter polish on the parcel detail page. Create one at console.anthropic.com |
| `ANTHROPIC_MODEL` | Optional. Claude model id (default `claude-sonnet-4-5`) |
| `SUPABASE_URL` | Supabase project URL (`https://glhdrtscwjnfwbzyquii.supabase.co`). Required for Google sign-in |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable key (`sb_publishable_…`). Preferred. Safe in the browser. Never put `service_role` or the Google client secret here |
| `SUPABASE_ANON_KEY` | Legacy anon JWT. Used only if `SUPABASE_PUBLISHABLE_KEY` is unset |
| `SUPABASE_AUTH_PROVIDERS` | Optional. Comma list of providers to offer (default `google,github,apple`). A provider still has to be enabled in the Supabase dashboard |

### 3b. Google sign-in setup

The app already calls `supabase.auth.signInWithOAuth({ provider: 'google' })` with PKCE, exchanges the code on return, stores a 90-day Landscape session, shows the signed-in account, and signs out. **Continue with Google** stays hidden until the Google provider is actually enabled — Auth’s `/auth/v1/authorize` returns `provider is not enabled` until then, and the landing card explains why.

These steps cannot be done from the repo. Do them in the dashboards, then redeploy is not required for the provider toggle (the app probes Auth settings on each load). Vercel already needs `SUPABASE_URL` and a publishable or anon key (step 4) before the probe can succeed.

1. **Google Cloud → Google Auth Platform → Clients → Create client.** Application type: **Web application**.
   - **Authorized redirect URI** (paste exactly): `https://glhdrtscwjnfwbzyquii.supabase.co/auth/v1/callback`
   - **Authorized JavaScript origins:** `https://landscape-henna.vercel.app` and, for local dev, `http://localhost:3000`
   - Copy the client ID and client secret. Do not commit them and do not put them in Vercel.
2. **Supabase → Authentication → Providers → Google.** Enable Google and paste that client ID and secret. Project: [landscape](https://supabase.com/dashboard/project/glhdrtscwjnfwbzyquii) (`glhdrtscwjnfwbzyquii`, us-east-1).
3. **Supabase → Authentication → URL configuration.**
   - **Site URL:** `https://landscape-henna.vercel.app` (or your custom domain).
   - **Redirect URLs** (allow-list):
     - `https://landscape-henna.vercel.app/**`
     - `https://landscape-henna.vercel.app/?auth=callback`
     - `http://localhost:3000/**`
     - `http://127.0.0.1:3000/**`
     - `https://landscape-henna.vercel.app/api/auth-native-callback` (iPhone Capacitor bridge)
     - `landscape://auth/callback` (deep link after the bridge)
     - `https://*.vercel.app/**` (optional, for preview deployments)
4. **Vercel env** (Project Settings → API on the Supabase project): `SUPABASE_URL=https://glhdrtscwjnfwbzyquii.supabase.co` and `SUPABASE_PUBLISHABLE_KEY` (or `SUPABASE_ANON_KEY`). Public keys only. Never `service_role`, the JWT secret, or the Google client secret. Redeploy after changing env vars.
5. **Google Auth Platform → Branding / consent screen** (to publish the app): Privacy policy `https://landscape-henna.vercel.app/privacy` and Terms of service `https://landscape-henna.vercel.app/terms`. Both pages are public and do not require sign-in.

GitHub and Apple use the same button row when you enable them the same way. Each provider console must allow the same Supabase callback URI.

**How the app behaves.** This is a static page plus Vercel functions, not Next.js, so the browser does not use `@supabase/ssr` cookies. Supabase Auth runs the Google PKCE dance only. The API then checks the access token with Auth (`/auth/v1/user`), requires a verified email, and inserts the same `sessions` row email codes use. The nav and Account card follow that session. Nationwide search, checkout, and Claude assists call `requireUser` and refuse a missing session. Sign out deletes the Landscape session and calls `supabase.auth.signOut()`. On the iPhone app, OAuth opens `@capacitor/browser`, returns through `/api/auth-native-callback` → `landscape://auth/callback`, and finishes the same exchange. The PKCE verifier stays in the app webview that started the flow; a raw `access_token` on a deep link is ignored.

Local check without Google credentials: `npm test` (the OAuth file does not need a database). To hit the live authorize endpoint as well: `OAUTH_LIVE=1 SUPABASE_PUBLISHABLE_KEY=… npm test -- test/oauth.test.js`. Until step 2 is done, that probe should return `provider is not enabled`.

### 4. Stripe (payments)
1. In Stripe → Developers → API keys, copy the **Secret key** and add it in Vercel as `STRIPE_SECRET_KEY`. Redeploy. That alone turns purchases on: the products and prices create themselves in Stripe the first time each one is bought, and a purchase is confirmed the moment the customer returns from checkout.
2. Recommended (keeps renewals and cancellations up to date the minute they happen, instead of the next time the customer opens the app): Developers → Webhooks → **Add endpoint** `https://<your app>/api/stripe-webhook` with events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `customer.subscription.updated`, `customer.subscription.deleted`. Copy the signing secret into `STRIPE_WEBHOOK_SECRET` on Vercel and redeploy.
3. **Customer billing portal** ("Manage billing" in the Account card): opens a Stripe Customer Portal session for the signed-in user. The API creates a portal configuration the first time it is needed (invoice history, payment-method update, cancel at period end), so no Dashboard setup is required. Optional: Stripe → Settings → Billing → Customer portal to customize branding / allowed features for the default configuration.

**Auth ↔ Stripe mapping (Supabase Auth):** each Landscape `profiles` row holds `auth_user_id` (Supabase `auth.users.id` when the user signed in with OAuth) and `stripe_customer_id` / `stripe_subscription_id` / `sub_status`. Checkout creates the Stripe Customer up front with metadata `landscape_user_id` + `auth_user_id`, and stamps the same ids on the Checkout Session (and subscription) metadata. Checkout, portal, and other signed-in actions accept either a Landscape session bearer token (after email code or `login_oauth` exchange) or a live Supabase Auth access token / JWT on `Authorization: Bearer …`.

Start with a test key (`sk_test_…`) and card `4242 4242 4242 4242`; switch to the live key when it all looks right. "Manage billing" works without any dashboard setup.

## Spending guardrails
Four layers keep the records bill bounded:
1. **Credits** — every record costs the user a credit; no credits, no search.
2. **Per-edition limits** (`LIMITS` in `api/_lib.js`) — searches per day (Free 3, Agent 10, Broker 25, Investor 50), previews per hour, owner lookups per day, and one running search per account.
3. **Dollar budgets** — every paid call is logged in `usage_events` with its estimated cost; new calls stop when the month's or day's budget would be exceeded, and the owner gets an email at 80% and 100%.
4. **Apify's own limit** — set a monthly spending limit in Apify Console → Settings → Limits as the backstop nothing in this code can override.

Production is off by default: nationwide search only runs on the live site once `NATIONWIDE_ENABLED=true` and a monthly budget are set. Preview deployments (any non-`main` branch, e.g. `dev`) run with the small default budget, which is how to test with a real token safely. The owner sees spend, budget and per-user usage in the app's **Usage & limits** card.

## Checking connections
Open `/api/health` on any deployment (for example `https://landscape-henna.vercel.app/api/health`). It answers with a yes/no for each connection — database, Apify (a real round-trip with the token, so a wrong or expired token shows up here), sign-in email, Supabase OAuth, Stripe — plus whether nationwide search is switched on and which GitHub commit is running. It never returns a secret. The same report sits at the top of the owner's **Usage & limits** card in the app, where the owner also sees which Apify account the site is using. The Apify connector inside claude.ai is Claude's own login and cannot be borrowed by a website: the site reaches your Apify account only through `APIFY_TOKEN` in Vercel.

## Claude assist (optional)
On a parcel’s detail page, signed-in users can:

- **Write brief with Claude** — turns scores, flags, and creative offers into a short action brief
- **Polish with Claude** — rewrites the off-market outreach letter while keeping the sender and address facts

Add `ANTHROPIC_API_KEY` (and optionally `ANTHROPIC_MODEL`) in Vercel, then redeploy. Daily assist caps live in `LIMITS.ai_per_day` in `api/_lib.js` (Free 3, Agent 20, Broker 40, Investor 60; owner 400). The proposal pack is part of the Broker and Investor editions. Calls are logged as `usage_events.kind = 'ai'` for the owner Usage panel.

## Sign-in
Two paths, same Landscape session:

1. **Supabase OAuth** — Google (and GitHub or Apple if you enable them). Needs `SUPABASE_URL` plus `SUPABASE_PUBLISHABLE_KEY` or `SUPABASE_ANON_KEY`, and the provider switched on in Supabase Auth. See [Google sign-in setup](#3b-google-sign-in-setup).
2. **Email code** — 6 digits, 10-minute life, 5 tries (Resend).

The app keeps a 90-day session token. Sessions are revoked by "Sign out" or by deleting rows from `sessions`. The liquid landing page is the first viewport; signed-in users skip into the app.

## How a nationwide search is billed
A search is a background job. `search_start` reserves the user's credits (20, 40 or 100), starts the Apify run with the user's filters (county / town / ZIP, property type, owner type, absentee, value range) and a spend cap, and records the job in `searches`. The browser then calls `search_poll` every few seconds; when the run finishes the API reads the rows, charges one credit per parcel actually returned, refunds the rest, and stores the mapped parcels on the job so a refreshed page can pick them up. Runs take one to two minutes because the actor reads the county's live feed. Government-owned parcels are always excluded.

## Running the free parts without accounts
Leave the database, Stripe and Apify variables unset and the New Hampshire pulls, CSV import, scoring, offers and letters all still work. Only "Find candidates nationwide", out-of-state owner lookups and the account card need them.

## Notes
- Owner names and mailing addresses are public record; the app is built for purchase inquiries, not marketing lists. Say so in your terms of service.
- Listing sites vary in how much they allow automated reading; the scraper reads a page you give it, once, and tells the user when a site refuses.
