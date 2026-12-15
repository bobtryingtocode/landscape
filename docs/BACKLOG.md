# Landscape backlog

Ranked for the next cycles. Order: (1) broken or insecure, (2) blocks a paying customer, (3) raises analysis quality, (4) agent features, (5) polish. Owner decisions that block the work sit at the top. Do not start a blocked item until the owner answers it.

Status key: `open`, `in progress`, `done` (cycle noted), `blocked`.

## Blocked on the owner

### B1. Production keys and spend caps — blocked
Nationwide search, customer sign-in email, and Claude are off in production because the tokens are unset. Monthly Apify budget is 0. Stripe is in **test** mode.

Needs the owner, in Vercel, without pasting secrets into chat or git: `APIFY_TOKEN`, `APIFY_MONTHLY_BUDGET_USD`, `NATIONWIDE_ENABLED=true` (production only, after the budget), `RESEND_API_KEY` and a verified `MAIL_FROM`, `ANTHROPIC_API_KEY` if briefs should work, and a decision to switch Stripe from test to live. Also enable at least one Supabase Auth provider if Google / GitHub / Apple sign-in should appear.

Customer questions and email replies go to `rwish@datarevvy.com` (`SUPPORT_EMAIL`). That does not require a verified sending domain. `MAIL_FROM` still uses Resend's shared test sender until a domain is verified in Resend. Verifying `datarevvy.com` is only needed if the From line should be an address on that domain.

This cycle will not spend money, create live prices, or turn nationwide on. `REGRID_API_KEY` is set in Vercel as a sandbox trial (2,000 records, limited counties, expires 14 January 2027). `REGRID_RECORD_LIMIT` defaults to 2000. Add `REGRID_USD_PER_RECORD` when you know the contract rate, and the five `STRIPE_PRICE_*` test Price ids before checkout can charge. Stripe stays in test mode.

### B5. On-market listing feed — blocked
See `docs/DECISIONS.md` D9. Do not sign a listing contract, create an account, or scrape a portal until the owner picks one.

### B4. Legal copy — blocked
Terms, privacy, the "not an appraisal / not legal advice / not brokerage" disclaimer, CAN-SPAM address line, and outreach templates need the owner (and counsel if they choose). Do not publish legal copy from this repo until they approve. A draft disclaimer is in `docs/DECISIONS.md` for review, not in the app.

---

## 1. Broken or insecure

### 1. Database TLS is not verified for non-Neon hosts unless `DB_SSL_CA` is set — open
Neon production verifies the certificate. A Supabase URL without `DB_SSL_CA` connects with `rejectUnauthorized: false`. Documented in the README. Not urgent while production stays on Neon. Do not weaken Neon.

## 2. Blocks a paying customer

### 2. Customer cannot sign in or search the US until B1 is done — blocked
Depends on B1. The code path exists.

### 3. Receipts and plan changes are only inside Stripe — open
The app can open the billing portal. There is no in-app receipt list. Acceptable short term if the portal keeps working. Do not build a second processor.

## 3. Raises analysis quality

### 4. Every number needs a source and a pull date — open
Nationwide Regrid and county-roll results now carry a source and a pull date on each field, and the parcel card shows them. New Hampshire Vision cards still only store the assessor URL. Scores still do not name a source. If a source was not called, say so. Never fill the gap with a guess.

### 6. Sold comps are typed in by hand — open
Fair value uses the user's `$/acre` or `$/sqft`. There is no sold-comp list with date, price, size, and distance. Add comps only from a real source, and show confidence as low when the only input is a typed ratio.

### 7. Usable area is a flag, not a measurement — open
Wetlands, slope, setbacks, and easements are not measured. The build score already drops when wetlands are "major" or unknown. Next step is a real layer with a date, or an explicit "not measured" on the dial. Do not invent acreage.

### 8. Off-market signals still missing — open
Not scored yet, and only if the record actually contains them: multi-parcel owner, nearby sales, expired or withdrawn listing, tax lien as its own field. Do not infer occupancy. Do not add age, family status, or any proxy.

### 9. Cache Apify county-roll pulls — open
Regrid parcels are cached by parcel id and pull date, and a repeated filter is not sent again. An Apify area export is still requested every time that path runs. Keep writing `usage_events`.

## 4. Agent features

### 10. Do-not-contact list and mail-merge — open
Store opt-outs and a do-not-contact list that letters and exports always honor. CSV of recipients with the approved template. No phone or text. Template text waits on B4.

### 11. Contact tracker and pipeline — open
Identified, contacted, responded, meeting, offer, closed. On the device until there is an account store for it.

### 12. Client profiles, shortlists, and a read-only share link — open
Separate from the agent's own search. Branded report. Link expires and does not expose other clients.

### 13. Prospecting board — open
Top off-market parcels in a saved area, refreshed on a schedule, ranked by deal × sell-likelihood. Needs B1 and a cache (item 9) so a schedule does not rerun paid pulls blindly.

### 14. Team accounts and roles — open
Brokerage owner, agent, read-only. Depends on real auth (B1) and row-level rules. SSO is a later add, not a custom password system.

## 5. Polish

### 15. Glossary and a first-run path — open
Plain definitions next to zoning, current use, absentee, perc, DOM, assessed value. A first session that builds one search and explains the two scores.

### 16. Compare up to 4, map and table views — open
Compare currently lists the whole shortlist. No map. Cards are the only results view besides the compare table.

### 17. Dark theme, contrast pass, reduced motion — open
Reduced motion is already respected. There is no dark theme. Check WCAG 2.1 AA on the glass surfaces (white text on the green landing is the first place to measure).

### 18. Saved searches and alerts — open
Name, rerun, compare two searches. Alert only when a new parcel id appears, not on a timer that refetches blindly.

### 19. Marketing page separate from the app — open
Pricing is already on the landing screen, and the sample set is labeled made-up. Still missing: a page aimed at agents, separate from the research app.

### 20. Monitoring, audit log, backups, rollback note — open
No uptime check beyond `/api/health`. No log of exports. No tested restore. Each release should say how to roll back the Vercel deployment. Add these before calling the product launch-ready.

## Done

### Free public map layers — done, this change
FEMA flood, USGS elevation, and a generic open ArcGIS parcel lookup. Off with `GIS_LAYERS=false`. Missing sources say so. Listing portals are refused.

### Prices match the approved table — done, cycle 3
Monthly plans are $20 / $40 / $60. Packs are $5 / 20 and $10 / 40. The $25 / $50 / $75 plans and the $25 / 100 pack are gone. Checkout reads test-mode Price ids from the environment and will not create a live price. Bundled credit counts are proposed in `docs/DECISIONS.md` D7 and live in `BUNDLED_CREDITS`.

### One credit is one owner record returned — done, cycle 3
The owner confirmed the rule. The nationwide form says it before Find runs.

### Regrid is the primary nationwide source — done, cycle 3
County rolls (Apify, and New Hampshire GRANIT / Vision) are the fallback when the sandbox does not cover the county, the 2,000-record trial is used up, or the token expires. Stored parcels are not fetched again. Tests use fixtures and do not call Regrid.

### Public assessor and listings calls are limited per network — done, cycle 2
Street 30, parcel 180, lookup 40, listings 15, each per 10 minutes. Counted in memory and in `rate_hits` when Postgres is connected.

### Nationwide search shows cost before it runs — done, cycle 2
The form states the credit reserve, the balance, and the records-cost estimate from the server. Find stays off when the balance is short. Preview stays free. The credit rule itself was not changed.

### Scores live in scoring.js — done, cycle 2
`dealScore` and `sellScore` are pure functions with fixture tests. The page calls that module.

### Stuck searches release reserved credits — done, cycle 2
A search still running or finishing after 15 minutes is marked failed. Reserved credits return once. Recent searches are listed on the Data screen.

### Listing fetch refused private and link-local targets — done, cycle 1
Public http(s) only. DNS answers and every redirect are checked. Covered by `test/ssrf.test.js`.

### One search settlement, one refund — done, cycle 1
The finishing poll claims the job. A repeated refund of the same ref does not add credits. Covered by the billing test against Postgres.

### Client safety on the page — done, cycle 1
Owner health report renders in the usage card. Parcel use text and coverage names are escaped. Links are http(s) only. Sample data is labeled made-up and does not use family-status or life-stage language. A blank state is not assumed to be New Hampshire. Service worker cache is `landscape-v2`. Covered by `test/ui-safety.test.js`.
