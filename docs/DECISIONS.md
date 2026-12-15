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

### D2. Which prices are official
**Status:** open. Code was not changed.

| | In the product today | In the brief |
|---|---|---|
| One-time | $5 / 20, $10 / 40, and $25 / 100 | $5 / 20 and $10 / 40 |
| Monthly | $25, $50, $75 (125, 300, 500 credits) | $20, $40, $60 with bundled credits |

The $5 and $10 packs match. The monthly editions and the $25 pack do not.

**Recommendation:** keep today's prices until you say otherwise, because existing test-mode customers and the billing tests are built on them. If you want the brief's monthly numbers, say so in one reply and name the credit allowance for each plan. A price change creates new Stripe prices; it does not rewrite charges already made.

### D3. Records source
**Status:** open. Provider was not changed.

Nationwide rows come from Apify actors (`scrapebench/us-county-property-records-export` and `shelvick/county-property-records`). New Hampshire uses the state parcel map and town Vision pages. Regrid is not called.

**Recommendation:** keep Apify and the New Hampshire sources until you have a Regrid contract and written display rules. A switch is a product change, not a drop-in, because field names, cost per record, and what we are allowed to show all change.

### D4. Legal pages and the letter
**Status:** open. Nothing legal was published.

The app has no terms of use, privacy policy, or disclaimer. The letter draft is the product's outreach template. It tells the owner there is no pressure and that a no means no follow-up, but it has no postal address, no formal opt-out list, and it has not been reviewed.

**Draft disclaimer, not in the product, for you to edit or reject:**

> Landscape is a research aid. Scores, value ranges, and seller-likelihood figures are estimates from the public records and comps you supply. They are not an appraisal, a legal opinion, or brokerage advice. Offers and letters are ideas to discuss with a licensed agent and an attorney before anyone sends them or relies on them. Owner names and mailing addresses shown here are public record and are for a purchase inquiry about that property, not for a marketing list.

**Also needs a decision, not a guess:** whether the product is offered as a tool the user operates (no brokerage) and who the CAN-SPAM sender is. State privacy request handling (access and deletion) is not built. Account rows can be deleted in the database by an operator; there is no self-serve deletion.

### D5. What a credit buys
**Status:** open. Behavior was not changed.

Today one credit is one parcel record returned with owner fields. A search reserves the count up front and refunds unused credits. The brief says a credit is consumed when a candidate is fully analyzed.

**Recommendation:** keep "one returned record" until you say otherwise. It is what the pricing page already tells people, and it is test-covered. "Fully analyzed" needs a definition (which fields, which sources) or customers will argue about the charge.

### D6. Fair Housing boundary
**Status:** decided by the brief. Restated so later cycles do not reopen it.

Score the property and the public record only. Allowed examples already in the product: years the parcel has been held, mailing address in another town, deed type (purchase, inheritance, trust, family transfer, company), no building on the record, current-use or easement, tax delinquency.

Not allowed, including in sample data, notes, and model prompts: age, race, ethnicity, religion, family status, disability, health, or a proxy for any of those (life stage, "empty nesters", "young family", neighbor gossip). Cycle 1 will remove the copies that cross this line. It will not add new personal signals.

## Closed

None yet.
