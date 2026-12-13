# Monetization ready (Landscape)

Use when the user asks how to collect revenue, go live paid, or why purchases/nationwide are off.

## Checklist (production Vercel)

1. **Database** — `POSTGRES_URL` / Neon or Supabase live (`/api/health` → database ok).
2. **Resend** — `RESEND_API_KEY` + verified `MAIL_FROM` so customer sign-in codes email.
3. **Stripe** — `STRIPE_SECRET_KEY`, webhook on `/api/stripe-webhook` for `checkout.session.completed`, `invoice.paid`, `customer.subscription.deleted`, `STRIPE_WEBHOOK_SECRET`, customer portal on.
4. **Apify** — `APIFY_TOKEN`, `APIFY_MONTHLY_BUDGET_USD` (and optional daily), Apify console spend limit as backstop.
5. **Nationwide** — `NATIONWIDE_ENABLED=true` on production only after budgets exist.
6. **Owners** — `OWNER_EMAILS` for unlimited ops access; `APP_URL` for checkout returns.
7. **Claude (optional assist)** — `ANTHROPIC_API_KEY` (and optional `ANTHROPIC_MODEL`); AI spend is separate from Apify dollar budgets.

## Plans (code)

Pay-as-you-go $5/$10/$25 → 20/40/100 credits. Starter $20/100, Pro $40/220, Max $60/360 monthly. 1 credit = 1 parcel record with owner data. No rollover.

## Verify

Open `https://landscape-henna.vercel.app/api/health`. All connections ok + nationwide ok + monthly budget > 0 before calling the business “revenue ready.”

Call `product-status` first; store a `feature-brief` only if code or UX gating still blocks paid use after env is set.
