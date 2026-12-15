# Landscape backlog

Ranked for the next cycles. Order: (1) broken or insecure, (2) blocks a paying customer, (3) raises analysis quality, (4) agent features, (5) polish. Owner decisions that block the work sit at the top. Do not start a blocked item until the owner answers it.

Status key: `open`, `in progress`, `done` (cycle noted), `blocked`.

## Blocked on the owner

### B1. Production keys and spend caps — blocked
Nationwide search, customer sign-in email, and Claude are off in production because the tokens are unset. Monthly Apify budget is 0. Stripe is in **test** mode.

Needs the owner, in Vercel, without pasting secrets into chat or git: `APIFY_TOKEN`, `APIFY_MONTHLY_BUDGET_USD`, `NATIONWIDE_ENABLED=true` (production only, after the budget), `RESEND_API_KEY` and a verified `MAIL_FROM`, `ANTHROPIC_API_KEY` if briefs should work, and a decision to switch Stripe from test to live. Also enable at least one Supabase Auth provider if Google / GitHub / Apple sign-in should appear.

This cycle will not spend money, create live prices, or turn nationwide on.

### B2. Monthly prices and the $25 pack — blocked
Code charges Agent $25, Broker $50, Investor $75, plus a $25 / 100-parcel pack. The brief says monthly plans at $20 / $40 / $60 and pay-as-you-go at $5 / 20 and $10 / 40 only. Changing prices is forbidden until the owner picks one table. Draft only: `docs/DECISIONS.md`.

### B3. Records provider — blocked
The brief names Regrid. The product reads county rolls through Apify and, in New Hampshire, GRANIT plus Vision. Switching providers changes cost, license, and what can be shown. Do not switch until the owner says so.

### B4. Legal copy — blocked
Terms, privacy, the "not an appraisal / not legal advice / not brokerage" disclaimer, CAN-SPAM address line, and outreach templates need the owner (and counsel if they choose). Do not publish legal copy from this repo until they approve. A draft disclaimer is in `docs/DECISIONS.md` for review, not in the app.

---

## 1. Broken or insecure

### 1. Database TLS is not verified for non-Neon hosts unless `DB_SSL_CA` is set — open
Neon production verifies the certificate. A Supabase URL without `DB_SSL_CA` connects with `rejectUnauthorized: false`. Documented in the README. Not urgent while production stays on Neon. Do not weaken Neon.

## 2. Blocks a paying customer

### 2. Customer cannot sign in or search the US until B1 is done — blocked
Depends on B1. The code path exists.

### 3. Credit rule does not match the brief — blocked
Brief: a credit is consumed when a candidate is fully analyzed. Code: a credit is consumed when an owner record comes back. Do not change the rule until the owner confirms which one they sell. Related to B2. The screen now says a search reserves credits and charges one per parcel that comes back. That sentence describes today's rule. It is not a change to the rule.

### 4. Receipts and plan changes are only inside Stripe — open
The app can open the billing portal. There is no in-app receipt list. Acceptable short term if the portal keeps working. Do not build a second processor.

## 3. Raises analysis quality

### 5. Every number needs a source and a pull date — open
Assessor URL is stored sometimes. Assessed value, sale, and score inputs should show where they came from and when. If a source was not called, say so. Never fill the gap with a guess.

### 6. Sold comps are typed in by hand — open
Fair value uses the user's `$/acre` or `$/sqft`. There is no sold-comp list with date, price, size, and distance. Add comps only from a real source, and show confidence as low when the only input is a typed ratio.

### 7. Usable area is a flag, not a measurement — open
Wetlands, slope, setbacks, and easements are not measured. The build score already drops when wetlands are "major" or unknown. Next step is a real layer with a date, or an explicit "not measured" on the dial. Do not invent acreage.

### 8. Off-market signals still missing — open
Not scored yet, and only if the record actually contains them: multi-parcel owner, nearby sales, expired or withdrawn listing, tax lien as its own field. Do not infer occupancy. Do not add age, family status, or any proxy.

### 9. Cache parcel records and count data cost per search — open
The same county search pays Apify again. Cache by parcel id and source date. Keep writing `usage_events`. Show that cost on the owner usage card per search, which it already does in aggregate.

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
