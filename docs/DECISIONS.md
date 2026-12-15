# Decisions

The owner decides these. Engineering will not guess, spend money, change prices, change data providers, delete user data, or publish legal text until there is a yes here.

## Open

### D1. Turn on production services, or stay dark
**Status:** open. Needs the owner.

Observed 15 December 2026 from production `/api/health` (commit `3f9b3db`):

- Database (Neon): connected.
- Stripe: connected, test mode, webhook secret present.
- Apify token: missing. Nationwide search off. Monthly budget 0.
- Resend: missing. Customers cannot receive a sign-in code.
- Anthropic: missing. Briefs, letter polish, and proposals off.
- Supabase Auth: no Google, GitHub, or Apple provider enabled.

**Recommendation:** set the tokens and a monthly Apify budget in Vercel, confirm `/api/health` is green in preview, then set `NATIONWIDE_ENABLED=true` on production only. Stay on Stripe test until a real purchase has been rehearsed. Do not paste keys into chat.

**If you do nothing:** the free New Hampshire path, scoring, and sample set keep working. Nobody can pay for a live nationwide search, and a normal customer cannot sign in.

### D4. Legal pages and the letter
**Status:** open. Nothing legal was published.

The app has no terms of use, privacy policy, or disclaimer. The letter draft is the product's outreach template. It tells the owner there is no pressure and that a no means no follow-up, but it has no postal address, no formal opt-out list, and it has not been reviewed.

**Draft disclaimer, not in the product, for you to edit or reject:**

> Landscape is a research aid. Scores, value ranges, and seller-likelihood figures are estimates from the public records and comps you supply. They are not an appraisal, a legal opinion, or brokerage advice. Offers and letters are ideas to discuss with a licensed agent and an attorney before anyone sends them or relies on them. Owner names and mailing addresses shown here are public record and are for a purchase inquiry about that property, not for a marketing list.

**Also needs a decision, not a guess:** whether the product is offered as a tool the user operates (no brokerage) and who the CAN-SPAM sender is. State privacy request handling (access and deletion) is not built. Account rows can be deleted in the database by an operator; there is no self-serve deletion.

### D6. Fair Housing boundary
**Status:** decided by the brief. Restated so later cycles do not reopen it.

Score the property and the public record only. Allowed examples already in the product: years the parcel has been held, mailing address in another town, deed type (purchase, inheritance, trust, family transfer, company), no building on the record, current-use or easement, tax delinquency.

Not allowed, including in sample data, notes, and model prompts: age, race, ethnicity, religion, family status, disability, health, or a proxy for any of those (life stage, "empty nesters", "young family", neighbor gossip). Cycle 1 will remove the copies that cross this line. It will not add new personal signals.

### D7. Bundled credits on the monthly plans
**Status:** open. Needs the owner. The dollar prices are already approved (D2).

These allowances are in `BUNDLED_CREDITS` at the top of `api/_lib.js`. One line changes them. They are a proposal, not a second price decision:

| Plan | Price | Proposed credits | Per credit | Why this number |
|---|---|---|---|---|
| Agent | $20 | 100 | $0.20 | The old $25 plan included 125. 100 keeps about $0.20 a credit, better than the $0.25 packs. |
| Broker | $40 | 240 | $0.167 | The old $50 plan included 300. Scaled by 40/50. |
| Investor | $60 | 400 | $0.15 | The old $75 plan included 500. Scaled by 60/75. |

Packs stay $0.25 a credit, so a monthly plan is the cheaper way to buy the same record. Say if you want different counts. No other code has to change.

### D8. Regrid dollars per record
**Status:** open. Needs the owner.

`REGRID_USD_PER_RECORD` is what we write on each fetched parcel in `usage_events`. The public docs describe a quota, not one retail price per parcel, so the default is 0. The sandbox is stopped by `REGRID_RECORD_LIMIT` (default 2,000), not by a dollar cap. `REGRID_MONTHLY_BUDGET_USD` applies only when you set it. A missing dollar cap does not turn Regrid off. No Regrid call is made from tests or from health, or when the key is missing.

## Closed

### D2. Which prices are official
**Status:** closed 15 December 2026. The owner approved the brief's table.

| Offer | Price | Credits |
|---|---|---|
| Single search | $5 once | 20 |
| Double search | $10 once | 40 |
| Agent edition | $20 / month | 100, proposed, see D7 |
| Broker edition | $40 / month | 240, proposed, see D7 |
| Investor edition | $60 / month | 400, proposed, see D7 |

The $25 / $50 / $75 editions and the $25 / 100 pack are removed from the product. Checkout uses test-mode Stripe Price ids from `STRIPE_PRICE_SEARCH20`, `STRIPE_PRICE_SEARCH40`, `STRIPE_PRICE_AGENT`, `STRIPE_PRICE_BROKER`, and `STRIPE_PRICE_INVESTOR`. The app does not create a Stripe Price. A live secret key is refused, including a restricted live key (`rk_live_`). A $25 checkout that was already opened still grants its 100 credits if the payment finishes. That pack cannot be bought again. An older test subscription still maps to the same edition name and receives the new allowance on the next paid renewal. Stripe keeps billing whatever Price object that subscription already has until you attach the new test Price.

### D3. Records source
**Status:** closed 15 December 2026. The owner approved Regrid as the primary nationwide source, with the current county rolls as fallback.

Nationwide search asks Regrid when `REGRID_API_KEY` is set. The key now in Vercel is a sandbox trial: it expires 14 January 2027, covers a limited set of counties (Regrid's plans page says 7), and allows 2,000 parcel records. `REGRID_RECORD_LIMIT` defaults to 2000. The app checks sign-in, credits, the daily search cap, and the production switch before it calls Regrid, and it reserves the records it is about to ask for so two searches cannot both slip past the cap. A county outside the sandbox, a used-up trial, or an expired token falls back to the Apify county rolls. A temporary error is not remembered. The screen says which source was used. The same property-type, owner, and absentee filters as the county-roll search are applied before a record is returned. New Hampshire GRANIT and Vision stay as the free local path. A dollar cap (`REGRID_MONTHLY_BUDGET_USD`) still applies when you set one. The token is not written to git or to logs.

Each Regrid parcel is stored by parcel id and pull date in `parcel_cache`. The same filter is not sent to Regrid again. Geometry is not requested and not stored. Every mapped field carries source `Regrid` and the pull date. `usage_events` records kind `regrid` with `REGRID_USD_PER_RECORD` times the number of parcels fetched. That unit price is not published as a single retail number in the docs we read; it stays 0 until you set it. See D8.

License notes, from Regrid's API terms and Data EULA as published on 15 December 2026 (`https://regrid.com/terms/api` and `https://regrid.com/terms/data-eula`):

- Integrating parcel data into this app, and looking parcels up by address or area, is a permitted use.
- Loading records into our database for the product is a permitted use.
- Bulk resale, a public bulk download, and showing assessment data in a way that lets the public scrape a large extract are not permitted.
- Parcel polygons may be shown on an interactive map in a way that does not hand customers a substantial copy of the geometries. This cycle does not draw those polygons.
- The record card says "Parcel data © Regrid".

Uncertain, for you to confirm with Regrid: whether a signed-in user's CSV of their own search (owner, values, no geometry) is inside your contract. The app still has that export. It is not a public page.

### D5. What a credit buys
**Status:** closed 15 December 2026. The owner confirmed the current rule.

One credit is one owner record that comes back. A search reserves the count first and returns the unused credits. The nationwide form says this before Find can run. "Fully analyzed" is not the rule.

