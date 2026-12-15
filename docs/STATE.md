# Landscape — state of the product

Cycle 1 audit, 15 December 2026. This describes the repository as it is, checked against the product brief. It does not invent live metrics. Production health below was read from `https://landscape-henna.vercel.app/api/health` at 2026-12-15T04:38:09Z (commit `3f9b3db` on `main`).

## What this is

Landscape is a single-page web app for people researching land and homes, on the market and off. A buyer can score a parcel, see why, and draft an offer or a letter. An agent can switch into an agent voice for the same letter. Nationwide owner records are metered with credits and Stripe. New Hampshire parcel and assessor pulls do not use credits.

There is no separate frontend build. `index.html` is the app. `api/` is four Vercel functions. Postgres (Neon in production today; Supabase is also supported) holds accounts, sessions, credits, and search jobs.

## Preview databases

Supabase preview branching is off for `supabase-rose-compass` (15 December 2026). A Vercel preview uses the production Supabase environment variables, so a preview test writes real production data. Do not run a destructive migration, a reset, or a delete from a preview.

## Architecture

```
Browser (index.html, service worker, manifest)
  |  localStorage: parcels, search settings, weights, session token
  |  POST /api/landscape   { action, ... }
  v
api/landscape.js          routes every action
api/_lib.js               Postgres, plans, sessions, Stripe, Apify, Claude
api/stripe-webhook.js     Stripe events
api/health.js             connection report, no secrets
api/auth-native-callback.js   iPhone OAuth bridge to landscape://
  |
  +-- Postgres (profiles, sessions, login_codes, credit_ledger, searches, usage_events, meta)
  +-- Stripe REST (checkout, subscriptions, portal)
  +-- Apify actors (county export, single-address lookup) when a token is set
  +-- Vision/VGSI assessor HTML (New Hampshire and other Vision towns)
  +-- Anthropic messages API (brief, letter polish, proposal) when a key is set
  +-- Resend (sign-in codes) when a key is set
  +-- Supabase Auth (Google / GitHub / Apple), only the publishable key in the browser

mobile/     Capacitor iOS shell around the same index.html
landscape-hop/   Head of Product agent (does not serve the website)
landscape-cto/   CTO agent (does not serve the website)
```

The browser keeps the working set of parcels on the device. The server does not store a user's parcel list, shortlist, letters, or client names. Signing in on a new phone does not bring the research with it. Backup and restore are a JSON file the user downloads.

## Data flow

**Free New Hampshire path.** The browser calls the NH GRANIT map for a town, then asks `/api/landscape` (`street`, `parcel`, `lookup`) to read that town's Vision assessor card. Owner name, mailing address, assessments, and sale history come from that public page. One card at a time, cached in server memory for six hours for the street index only. Nothing is written to Postgres.

**Nationwide path (paid).** Signed-in user starts `search_start`. The server checks plan limits and the Apify dollar budget, reserves credits (20, 40, or 100), starts the Apify county-export actor with a spend cap, and stores a row in `searches`. The browser polls `search_poll` every few seconds. When the run succeeds, rows are mapped to parcels, unused credits are refunded, and the parcel JSON is saved on the job. A single address outside that flow uses `lookup_us` (1 credit if a record is found, refunded on a miss).

**Listings.** The user pastes a public listings URL. `listings` fetches that page from the server and pulls address and asking price from schema.org JSON-LD, with a text fallback. There is no licensed listing feed.

**Scoring, offers, letters.** `dealScore`, `sellScore`, and `offers` run in the browser from the parcel fields plus the search weights and the town comps the user typed. They do not call the server. Claude (`ai_brief`, `ai_letter`, `ai_proposal`) is optional and only restates the JSON the browser sends. The model is instructed not to invent comps.

**Billing.** Checkout creates Stripe prices from `PLANS` in `api/_lib.js` the first time each price is bought. Returning from Checkout and the webhook both call the same idempotent credit functions. A renewal refills the monthly allowance only after the invoice is paid. Bought credits are kept aside so a renewal does not erase them.

## Screens

| Screen | What the user can do | Notes |
|---|---|---|
| Start | Read the pitch, try the sample set, sign in (email code or OAuth buttons when providers are on), see prices | First view. Signed-in users can still open it. |
| Search | Town, state, land vs home, budget, acreage, beds, size, must-haves, town comps, score weights | Weights always retotal 100. Comps are whatever the user types. There is no map and no saved named search. |
| Parcels | Ranked cards, sort, on/off-market/shortlist filters, CSV export | Empty until the user adds data or loads the sample set. |
| Parcel detail | Deal dial, sell-likelihood reasons, offer ideas, letter, Claude buttons, print | Opens from a card. Not in the tab bar. |
| Compare | Table of the shortlist | Every saved parcel, not capped at 4. |
| Data | Manual parcel form, NH live pull, nationwide search, account and pricing, CSV import, backup, name and brokerage for letters, owner usage panel | Nationwide controls lock until sign-in. |

Phone layout: tab bar with Start, Search, Parcels, Compare, Data. Desktop: the same sections in the top bar. Light theme only. Installable: web manifest and a service worker cache the shell. No install prompt, no dark theme.

The sample set is labeled Demo on each card and the toast says the parcels, owners, and comps are made up. It is there so someone can see scoring without a live feed. It is not a source of market facts.

## Integrations

| System | Role | Production on 15 Dec 2026 |
|---|---|---|
| Neon Postgres | Accounts, credits, jobs | Connected. Certificate verified. |
| Stripe | Packs and editions | Connected, **test mode**, webhook secret present. Not taking live charges. |
| Apify | Nationwide owner records | **Not connected.** `APIFY_TOKEN` unset. |
| Resend | Sign-in email | **Not connected.** Only owner emails can sign in, and the code is shown in the app. |
| Anthropic | Brief, letter polish, proposal | **Not connected.** |
| Supabase Auth | Google / GitHub / Apple | Project is known to the health check. **No OAuth provider is enabled**, so those buttons stay hidden. |
| NH GRANIT + Vision | Free NH parcels and assessor cards | No key. Works when those public sites answer. |
| Regrid | Requested in the brief | **Not integrated.** Do not switch providers without an owner decision. |
| Sentry / analytics / uptime | Requested in the brief | **Not present.** |

`/api/health` returns 503 while Apify is missing, because a missing token marks the whole check failed. The database itself was fine.

## What works in code

- New Hampshire parcel map pull, Vision assessor cards, and merging a listings page into the list.
- Deal score 0–100 with five parts (price, buildability, utilities, access, acreage fit), flags when a fact is missing, and user weights.
- Sell-likelihood score from the record: years held, absentee mailing address, how the deed reads (purchase, inheritance, trust, family transfer, company), vacancy when there is no building or an explicit vacancy flag, current-use and easement, tax delinquency. Each point has a sentence.
- Offer ideas with example numbers taken from that parcel's price and assessment. Letter draft in buyer or agent voice. Copy button. Print view.
- Claude brief, letter polish, and proposal pack, with a daily cap and the proposal limited to Broker and Investor, when `ANTHROPIC_API_KEY` is set.
- Email code sign-in (when Resend is set), 90-day session, OAuth exchange when Supabase providers are on, iPhone return link.
- Credits: packs never expire, monthly allowance does not roll over, unused search credits come back, failed search returns credits, owner accounts are not charged.
- Stripe checkout, upgrades, downgrades, failed renewal, cancel at period end, billing portal, webhook plus a catch-up when the app opens.
- Owner usage panel: month spend, per-user estimates, plan limits. Cost is an estimate (`$0.02` export row, `$0.05` lookup, `$0.015` Claude), not an invoice from the vendor.
- CSV import and export. PWA shell. Billing tests cover the paid path when `TEST_DATABASE_URL` points at Postgres.
- Deal and sell-likelihood math lives in `scoring.js`. The page and `test/scoring.test.js` use the same functions. Fixtures are made-up parcels, not real records.
- Before a nationwide search, the Data screen states how many credits it will reserve, the signed-in balance, and the estimated records cost when the server has sent that cost. Find stays off when the balance cannot cover the reserve. Preview stays free. One credit is still one parcel that comes back.
- A nationwide search that is still running or finishing after 15 minutes is marked failed and reserved credits are returned, unless a refund for that search was already written. Recent searches are listed under the nationwide form.
- Public street, parcel, address lookup, and listings calls are limited per network over 10 minutes (30, 180, 40, and 15). The count is kept in memory and, when Postgres is connected, in `rate_hits`, so a new server instance does not reset it.

## Fixed in cycle 1

1. **Listing fetch is no longer an open proxy.** A listings URL must be public http or https. Loopback, link-local, and private addresses are refused, including when a public name resolves to one, and each redirect is checked again. Pages over 2 MB are refused.
2. **A finished search refunds once.** One poll claims the job. A second poll waits or reads the finished result. A second refund row for the same ref cannot be inserted.
3. **The owner connections panel has its own element** (`usageConn`), so `/api/health` shows on the usage card.
4. **Parcel text is escaped** in the list, coverage names are escaped, and assessor or listing links render only for http(s) URLs.
5. **Sell-likelihood copy no longer says "life-stage."** A long hold is described as a long hold on the record. The sample set is labeled as made-up and does not use family-status notes or invented personal names. The letter template was not rewritten (see decisions).
6. **A blank state is no longer treated as New Hampshire.** The live parcel map still only runs for NH, and it says so.

## Fixed in cycle 2

1. **Public pulls are rate limited** per network address: street lists 30, assessor cards 180, address lookups 40, listings pages 15, each per 10 minutes.
2. **The nationwide form shows the reserve, the balance, and the records-cost estimate** before Find runs, and Find stays off when the balance is short.
3. **Scores are a shared module** with fixture tests. The page no longer owns a private copy of the math.
4. **A search that is still open after 15 minutes is marked failed** and reserved credits come back once. The recent-search list shows that status.

## What is still broken or unsafe

1. **Database TLS is not verified for non-Neon hosts unless `DB_SSL_CA` is set.** Neon production verifies the certificate. A Supabase URL without `DB_SSL_CA` connects with `rejectUnauthorized: false`. Not urgent while production stays on Neon.
2. **There is no eslint config.** `npm run check` syntax-checks the API and the scoring module with `node --check`. The agent packages typecheck with `tsc`.

## What is missing against the brief

Search: drawing on a map, named saved searches, rerun and compare of searches, alerts, school district, flood zone, distance to points, road frontage as a measured field. Wetlands and flood are manual flags or unknown, not a GIS layer outside the NH map.

Data: Regrid is not connected. No cache of parcel records across users (each search pays Apify again). No source and pull date on every number (assessor URL and enrich time exist on some parcels only). Sold comps are not fetched. The user types a town `$/acre` or `$/sqft`. Listings are a page the user pastes, not a feed, and there is no adapter boundary documented for swapping in a licensed feed.

Scores: no separate usable-acreage after slope, setbacks, and easements beyond the wetlands and access flags. No confidence on the value range. "Strong deal / fair / overpriced" exists as verdict bands, not a lender-ready report. Total cost to own (site work and construction) is not calculated.

Off-market rank: sort by deal × likelihood exists. There is no scheduled prospecting board. Multi-parcel ownership, nearby sales, and expired listings are not signals. Withdrawn listings are not read.

Outreach: one letter, not a mail-merge file, no contact tracker, no do-not-contact list, no opt-out that is stored and always honored. Phone and text are not offered, which matches the brief. The letter is a template and has not had owner legal review. It does not include a physical postal address block for CAN-SPAM.

Agent workspace: buyer/agent is a toggle, not accounts. No client profiles, branded share link, pipeline, CRM export, or team roles.

Buyer guidance: no first-run walkthrough, no glossary. Compare is the whole shortlist. Spreadsheet export exists.

Business: prices in code are not the brief's monthly prices. See decisions. Credits are spent per parcel record returned, not per "fully analyzed" candidate. There is an owner usage view, not a full admin console (no user admin, no failed-job queue, no feature flags). No receipts UI beyond the Stripe portal. No refund button for a human (short-result refunds are automatic).

Enterprise: no 2FA, no brokerage SSO, no audit log of views and exports, no tenant isolation beyond one user id (data is mostly on the device), no rate limit on the public actions except login codes and the paid guards, no dependency or secret scanning config in the repo, no backup restore drill, no documented rollback, no error monitor, no analytics. Schema is applied by the API on first use. Tests cover billing well and do not cover scoring. There is no linter config. The two agent packages typecheck with `tsc` after their own `npm install`.

Legal pages: no terms, privacy policy, disclaimer, or data-deletion flow in the product. Fair Housing, CAN-SPAM, and data-license questions are listed under decisions and are not guessed here.

Ready for market: a new buyer cannot yet search an arbitrary US town unaided, because nationwide records are off and sign-in email is off. An agent cannot add a client or send a tracked letter. Billing code is in place in test mode. This is not a launch checklist pass.

## Pricing as shipped

Source: `PLANS` and `BUNDLED_CREDITS` in `api/_lib.js`. One credit is one owner record that comes back. The monthly credit counts are proposed and marked in `docs/DECISIONS.md` D7.

| Offer | Price | Credits |
|---|---|---|
| Single search | $5 once | 20 |
| Double search | $10 once | 40 |
| Agent edition | $20 / month | 100 |
| Broker edition | $40 / month | 240 |
| Investor edition | $60 / month | 400 |

Nationwide records try Regrid first when a key and a monthly cap are set, and use county rolls otherwise.
