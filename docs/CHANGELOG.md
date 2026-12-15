# Changelog

Plain-language notes for the owner. Newest cycle at the top.

## Deal maths — 15 December 2026

The purchase maths now lives in one file, `finance.js`, with tests. Nothing on the screen changed. A payment, a cap rate, a flip, and a comp adjustment are calculated only from the numbers you pass in. There is no built-in mortgage rate and no built-in construction price. If there are no comps, the value is blank and the note says source unavailable. Draft sentences for value, costs, returns, and payment are in that file for a later screen. They are not approved legal text, and they are not shown yet.

## Public map layers — 15 December 2026

A parcel page can check three free public sources for any US place: the FEMA flood zone, the USGS elevation, and an open county parcel service when that county publishes one. Each line names the source and the day it was read. If a source does not answer, the line says source unavailable. Nothing is filled in by guesswork. Flood and elevation are facts on the card. They do not change the score. Set `GIS_LAYERS=false` to turn these lookups off.

Zillow, Realtor.com, Redfin, Trulia, and Homes.com are not read, including when a link redirects there. A source that answers with an error is marked unavailable. A missing map point is not treated as zero. A licensed listing feed is written up in `docs/DECISIONS.md` for you to approve. Nothing was signed and nothing was charged. What each current source covers is in `docs/DATA_COVERAGE.md`.

**What was tested.** 92 automated tests passed, including billing against Postgres. Syntax check passed. The new layer tests use saved responses and do not call FEMA, USGS, Census, or ArcGIS.

## Support address — 15 December 2026

Questions in the app, and the reply-to line on sign-in and budget emails, go to rwish@datarevvy.com. The address lives in one place (`SUPPORT_EMAIL`) so it can be changed later. The From line is unchanged, so Resend still sends from its shared test sender until a domain is verified. On the dark start screen the address is light text inside that screen, so it stays readable.

## Cycle 3 — 15 December 2026

**What shipped.** The prices you approved, the credit rule you confirmed, and Regrid as the first nationwide source. Legal pages were not written. Stripe was not switched to live. No Regrid call was made.

- Monthly plans are $20, $40, and $60. One-time packs are $5 for 20 records and $10 for 40. The $25, $50, and $75 plans and the $25 / 100 pack are gone. Checkout uses test Price ids you set in the environment (`STRIPE_PRICE_AGENT` and the four others). The app will not create a Stripe price, and a live key is refused.
- The monthly credit counts are a proposal (100, 240, and 400) in `BUNDLED_CREDITS` and in `docs/DECISIONS.md`. One line changes them when you pick different numbers.
- One credit is one owner record that comes back. The nationwide form says that before Find runs.
- When `REGRID_API_KEY` is set, a nationwide search asks Regrid first. The token in Vercel is a sandbox trial (2,000 records, a limited set of counties, expires 14 January 2027). The app stops before `REGRID_RECORD_LIMIT` (default 2,000), remembers a county the sandbox does not cover, and does not fetch a stored parcel again. A county outside the sandbox, a used-up trial, or an expired token uses county rolls, and the screen says so. Each Regrid field is labeled with the source and the pull date. Tests use a saved response and do not call Regrid. The token is not in git or in logs.
- A search checks credits and the daily limit before Regrid is called. Two searches share one record counter, so they cannot both pass the 2,000 cap. A temporary Regrid error is tried again later. Words inside a parcel record do not turn the trial off. Property type, owner type, and absentee filters apply to Regrid results. A live restricted Stripe key is refused. A $25 checkout that was already opened still grants its 100 credits if it is paid.
- Regrid is asked for the land use before the record limit, using Regrid's own activity codes. Owner type is applied after the records arrive, from the owner name, so a private owner is not dropped by an ownership code. A page that does not match is not saved as "nothing there." Matches on a mixed page are kept. A named owner with no owner-type field still counts as an individual. A reservation is given back if the request fails before Regrid answers, and a lookup is still counted if saving it fails.
- A nationwide search takes the daily slot and the one-at-a-time lock before it calls Regrid. A second search from the same account at the same time is refused. An address lookup takes its daily slot the same way. If that search dies or comes back with nothing, the slot and the reserved credits are released once the 60-second request is over, and the county-roll run is saved before its cost is written.

**What was tested.** 86 automated tests passed, including billing against Postgres. Syntax check passed. The app was opened at desktop and phone widths.

**What is next.** Production keys and Stripe live mode are still yours (B1). Legal pages and the letter are still yours (B4). Confirm the monthly credit counts (D7) and the Regrid dollars per record (D8). The Vercel preview still fails before a build starts.

**Decisions needed.** B1 and B4, plus D7 and D8. None of those were guessed into a live charge or a legal page.

## Cycle 2 — 15 December 2026

**What shipped.** Four items from the open list. Prices, the records source, legal text, and the meaning of a credit were not changed.

- Street lists, assessor cards, address lookups, and pasted listings pages are now limited per network, so the app is harder to use as a scraper. A normal New Hampshire pull, which looks up each card, still fits: that limit matches a full parcel list.
- Before Find candidates runs, the screen says how many credits it will reserve, what your balance is, and the estimated records cost when the server has provided it. If the balance is short, Find stays off. Preview count stays free.
- The deal score and the sell-likelihood score now live in one shared file, with tests on made-up parcels. A long hold is still described as a long hold, not a life stage.
- A nationwide search that is still open after 15 minutes is marked "did not finish," and the credits it reserved come back. If the records source already finished, the results are saved instead. A refund that does not land is tried again. Recent searches show that status on the Data screen.

**Follow-up.** The cycle 1 review fixes are on this branch too. A duplicate refund gives back only the extra bought credits that are still on the account, so money already spent stays spent, and the bought balance cannot sit above the total. A paid plan that already lost the duplicate rows is corrected too. Starting credits that were never written to the ledger stay bought credits, and credits already spent are not given back. Listings addresses are sent without IPv6 brackets and without using an IP as a TLS name. The database setup version moved forward so a database that already applied the previous setup still picks this up.

**Follow-up on searches.** A nationwide search returns unused credits only after the result is saved. If that save loses to a failure, the whole reserve comes back. If the records source says it finished but the rows cannot be read, the search is marked failed and the reserve comes back.

**What was tested.** 63 automated tests passed, including billing against Postgres. Syntax check passed. The app was opened at desktop and phone widths: the sample scores still load, and the nationwide form explains the reserve before anyone searches.

**What is next.** Signing in and searching the US still wait on the production keys. After that, the next product gap is putting a source and a date on every number, and sold comps that come from a real source.

**Decisions needed.** Same as cycle 1. Live keys and budget, which price table is official, whether to stay on the current records source, and approval of legal pages and the letter. The credit rule (one returned parcel versus one fully analyzed candidate) is also still yours to confirm.

## Cycle 1 — 15 December 2026

**What exists.** A research app for parcels you add yourself or pull in New Hampshire, with deal and sell-likelihood scores, offer ideas, and a letter draft. Sign-in, credits, and Stripe are built. Nationwide records, sign-in email, and Claude are off in production until you set the keys. Stripe is in test mode, not live. The full map of screens and gaps is in `docs/STATE.md`.

**Follow-up on review.** The refund lock is created even if an earlier double refund is already in the ledger (the extra is taken back off the balance, including bought credits on a paid plan). Bought credits the customer already spent are left alone, and the bought balance cannot end up higher than the total balance. A database that already deleted the duplicate rows still corrects a paid plan. Two servers applying that cleanup at once cannot both subtract the extra. A listings fetch connects to the address it already checked. An IPv6 address is sent without brackets, and an IP address is not used as a TLS name. A slow page is cut off while the body is still downloading. Two lookups in the same instant get separate refunds. A search that is still finishing counts as in progress. A New Hampshire map pull stores the state on each parcel so owner refresh can run.

**What shipped.** Three safety fixes, no price changes and no new data source.

- Pasting a listings link can no longer be aimed at a private or cloud-internal address. Redirects are checked too.
- If two browsers finish the same nationwide search at once, unused credits come back once, not twice.
- The owner connections panel shows up in the right place. Parcel text cannot inject HTML. The sample set is clearly made up and no longer hints at family status or "life stage." Leaving the state blank no longer silently means New Hampshire.

**Follow-up on starting credits.** A new account can begin with credits that were never written to the ledger. Those still count as bought credits on a paid plan, including when an earlier repair had already removed them.

**Follow-up on starting credits.** Those opening credits are counted before later spends, so credits the customer already used are not given back as bought credits. The account is locked while that repair reads the balance.

**What was tested.** All 48 automated tests passed, including the billing suite against Postgres. `npm run check` syntax-checked the API. The two internal agent projects typechecked. The app was opened in a browser at desktop and phone widths. There is no separate eslint config in this repo.

**What is next.** The highest open item is a rate limit on the public assessor and listings actions. After that, show the credit cost before a nationwide search runs. Neither is possible for a paying customer until the production keys in decision D1 are set.

**Decisions needed.** `docs/DECISIONS.md`: turn on live keys and an Apify budget or stay dark; which price table is official; stay on the current records source or move to Regrid; approve legal pages and the letter. None of those were changed.
