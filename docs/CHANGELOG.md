# Changelog

Plain-language notes for the owner. Newest cycle at the top.

## Payment on a deal — 15 December 2026

Open any parcel and tap Payment. You see a monthly principal-and-interest estimate once you type an interest rate, and the cash you would need at closing once every closing line is filled in, including zeros. The rate is never filled in for you. Taxes and insurance stay out of the monthly number until you enter them. The assessor total is shown and is not used as the price unless you tap that button. Loan presets only set a down payment and a term, and each one names its public source. The draft legal sentences are still not shown. A negative amount is not used in the payment. Points you already typed are not listed as missing when the loan is not known yet. A return copied from a payment is cleared when that payment is no longer complete. The price hint updates as you edit the price.

## Returns on a parcel — 15 December 2026

Open any parcel and tap Returns. Yearly rent, vacancy, and operating expenses stay blank until you type them. A blank is not treated as zero, and Landscape does not look up a rent. If you already typed sales on Value, that likely price is used and labelled. If you already entered a payment, that yearly principal and interest is used and labelled. A repair total, when one is saved, is shown and is not subtracted as a yearly expense. Cap rate, cash-on-cash, and debt coverage each stay blank until their own inputs are present. The draft legal sentence is still not shown.

## Value on a parcel — 15 December 2026

Open any parcel and tap Value. You can type sales you already know, with a price, a size, a date, and a distance. The screen shows a low, a likely, and a high figure from those sales only. One sale makes the whole range. No sale leaves the range blank and says the source is unavailable. The assessed total and this parcel's own deed stay on the screen and are not counted as comps. A rate saved on Search is labeled as a rate, not a sale. Regrid is named only when that record is already on the parcel. This screen does not look up a new source, and it does not fetch a listing site. The draft legal sentence is still not shown.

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
