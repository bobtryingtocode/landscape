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

### 1. Listing page fetch is an open proxy — open
`POST /api/landscape` action `listings` downloads any http(s) URL with no sign-in and follows redirects. A caller can aim it at link-local, loopback, or private addresses. Fix: allow only public hosts, check DNS answers, re-check every redirect, cap size and time. Test the blocked cases.

### 2. Overlapping search polls can refund the same credits twice — open
`search_poll` refunds unused credits whenever it still sees `status = running`. Two polls at the finish both refund. The ledger unique indexes do not cover refund refs. Fix: one worker claims the job, and a second refund of the same ref does nothing. Test with two polls in flight.

### 3. Owner connections panel is wired to the wrong box — open
Two elements share `id="connOut"`. The usage card never receives `/api/health`. Rename the usage target and point `loadHealth` at it.

### 4. Unescaped parcel text and unsafe links — open
Parcel list prints `land_use` as HTML. Detail links put `source_url` in `href` with no protocol check. Escape text. Allow only http(s) links.

### 5. Sell-likelihood wording and the sample set infer protected traits — open
"Life-stage sellers" reads age into a long hold. The sample note "Empty nesters per neighbor" and the name "Young Family Trust" are not public-record facts and teach the wrong kind of signal. Keep years-held, trust, and inheritance as record facts. Drop the life-stage gloss. Make the sample obviously fictional and strip family-status notes. Do not rewrite the letter template in this change (legal review, B4).

### 6. Blank state defaults to New Hampshire — open
`liveTown` and owner refresh use `|| 'NH'`. Ask for a state instead of assuming one. The free map pull can keep explaining that the live parcel map is New Hampshire only.

### 7. No rate limit on public assessor and listing actions — open
Login codes are limited. `street`, `parcel`, `lookup`, and `listings` are not. After the proxy fix, add a simple per-IP limit so the app cannot be used to hammer Vision or listing sites.

### 8. Database TLS is not verified for non-Neon hosts unless `DB_SSL_CA` is set — open
Neon production verifies the certificate. A Supabase URL without `DB_SSL_CA` connects with `rejectUnauthorized: false`. Documented in the README. Not urgent while production stays on Neon. Do not weaken Neon.

### 9. Service worker can keep an old app shell — open
Cache name is `landscape-v1`. Bump it whenever `index.html` changes so phones pick up the fix.

## 2. Blocks a paying customer

### 10. Customer cannot sign in or search the US until B1 is done — blocked
Depends on B1. The code path exists.

### 11. Show cost and balance before a nationwide search, in plain language — open
Credits are reserved and the button says "20 credits", but a user with zero credits finds out after tapping. Show balance, the credit cost, and the data-cost estimate, and disable Find when the balance is short. Preview stays free.

### 12. Credit rule does not match the brief — open
Brief: a credit is consumed when a candidate is fully analyzed. Code: a credit is consumed when an owner record comes back. Do not change the rule until the owner confirms which one they sell. Related to B2.

### 13. Failed and stuck searches are invisible — open
A job stuck in `running` after the function dies holds reserved credits until someone polls. There is no admin list of failed jobs. Add a visible status and a way to release a job that has been running past the actor timeout.

### 14. Receipts and plan changes are only inside Stripe — open
The app can open the billing portal. There is no in-app receipt list. Acceptable short term if the portal keeps working. Do not build a second processor.

## 3. Raises analysis quality

### 15. Every number needs a source and a pull date — open
Assessor URL is stored sometimes. Assessed value, sale, and score inputs should show where they came from and when. If a source was not called, say so. Never fill the gap with a guess.

### 16. Sold comps are typed in by hand — open
Fair value uses the user's `$/acre` or `$/sqft`. There is no sold-comp list with date, price, size, and distance. Add comps only from a real source, and show confidence as low when the only input is a typed ratio.

### 17. Usable area is a flag, not a measurement — open
Wetlands, slope, setbacks, and easements are not measured. The build score already drops when wetlands are "major" or unknown. Next step is a real layer with a date, or an explicit "not measured" on the dial. Do not invent acreage.

### 18. Off-market signals still missing — open
Not scored yet, and only if the record actually contains them: multi-parcel owner, nearby sales, expired or withdrawn listing, tax lien as its own field. Do not infer occupancy. Do not add age, family status, or any proxy.

### 19. Tests for scoring — open
Billing is tested. `dealScore` and `sellScore` live only in the page, so a regression is invisible. Move the pure math to a module both the page and `node --test` can run. Fixture parcels, no network.

### 20. Cache parcel records and count data cost per search — open
The same county search pays Apify again. Cache by parcel id and source date. Keep writing `usage_events`. Show that cost on the owner usage card per search, which it already does in aggregate.

## 4. Agent features

### 21. Do-not-contact list and mail-merge — open
Store opt-outs and a do-not-contact list that letters and exports always honor. CSV of recipients with the approved template. No phone or text. Template text waits on B4.

### 22. Contact tracker and pipeline — open
Identified, contacted, responded, meeting, offer, closed. On the device until there is an account store for it.

### 23. Client profiles, shortlists, and a read-only share link — open
Separate from the agent's own search. Branded report. Link expires and does not expose other clients.

### 24. Prospecting board — open
Top off-market parcels in a saved area, refreshed on a schedule, ranked by deal × sell-likelihood. Needs B1 and a cache (item 20) so a schedule does not rerun paid pulls blindly.

### 25. Team accounts and roles — open
Brokerage owner, agent, read-only. Depends on real auth (B1) and row-level rules. SSO is a later add, not a custom password system.

## 5. Polish

### 26. Glossary and a first-run path — open
Plain definitions next to zoning, current use, absentee, perc, DOM, assessed value. A first session that builds one search and explains the two scores.

### 27. Compare up to 4, map and table views — open
Compare currently lists the whole shortlist. No map. Cards are the only results view besides the compare table.

### 28. Dark theme, contrast pass, reduced motion — open
Reduced motion is already respected. There is no dark theme. Check WCAG 2.1 AA on the glass surfaces (white text on the green landing is the first place to measure).

### 29. Saved searches and alerts — open
Name, rerun, compare two searches. Alert only when a new parcel id appears, not on a timer that refetches blindly.

### 30. Marketing page separate from the app — open
Pricing is already on the landing screen. A public demo that does not imply the sample owners are real. Agent-specific explanation of the workflow.

### 31. Monitoring, audit log, backups, rollback note — open
No uptime check beyond `/api/health`. No log of exports. No tested restore. Each release should say how to roll back the Vercel deployment. Add these before calling the product launch-ready.

## Done

None yet this cycle. The three items to ship first are 1, 2, and 3–6 together (proxy, double refund, and the client safety bugs).
