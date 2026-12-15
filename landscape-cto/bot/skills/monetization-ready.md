# Monetization ready (Landscape)

Use when the user asks how to collect revenue, go live paid, or why purchases/nationwide are off.

## Checklist (production Vercel)

1. **Database** — `POSTGRES_URL` / Neon or Supabase live (`/api/health` → database ok).
2. **Resend** — `RESEND_API_KEY` + verified `MAIL_FROM` so customer sign-in codes email.
3. **Stripe** — test secret key plus `STRIPE_PRICE_SEARCH20`, `STRIPE_PRICE_SEARCH40`, `STRIPE_PRICE_AGENT`, `STRIPE_PRICE_BROKER`, `STRIPE_PRICE_INVESTOR`. The app does not create Prices and refuses a live key. Purchases confirm on return from checkout. Recommended: webhook on `/api/stripe-webhook` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `customer.subscription.updated`, `customer.subscription.deleted` + `STRIPE_WEBHOOK_SECRET`.
   - **Sign in with Google** — Supabase → Authentication → Providers → Google on, Site URL set to the app (`/api/health` → oauth ok). Email codes work without it.
4. **Apify** — `APIFY_TOKEN`, `APIFY_MONTHLY_BUDGET_USD` (and optional daily), Apify console spend limit as backstop.
5. **Nationwide** — `NATIONWIDE_ENABLED=true` on production only after budgets exist.
6. **Owners** — `OWNER_EMAILS` for unlimited ops access; `APP_URL` for checkout returns.
7. **Claude (optional assist)** — `ANTHROPIC_API_KEY` (and optional `ANTHROPIC_MODEL`); AI spend is separate from Apify dollar budgets.

## Plans (code)

One-time searches $5/$10 → 20/40 parcels (never expire). Editions, monthly: Agent $20/100, Broker $40/240, Investor $60/400 (credit counts are the proposal in DECISIONS D7; no rollover; Broker and Investor include the proposal pack). 1 credit = 1 owner record returned. Source of truth: `PLANS`, `BUNDLED_CREDITS`, and `LIMITS` in `api/_lib.js`.

## Verify

Open `https://landscape-henna.vercel.app/api/health`. All connections ok + nationwide ok + monthly budget > 0 before calling the business “revenue ready.”

Call `product-status` first; store a `feature-brief` only if code or UX gating still blocks paid use after env is set.
