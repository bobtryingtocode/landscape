# Pricing analytics and offer proposals

Use when the topic is comps, ask vs market, offer numbers, or proposal/letter packs.

## What ships today

- Market estimate from parcel or town comps (`$/acre`, `$/sq ft`) and assessed fallbacks with warnings
- Deal score vs that estimate; creative offer structures (cash, financing, option, lease-purchase, ROFR, rent-back, tax cure)
- Claude **deal brief** and **letter polish** (signed-in; plan daily caps); no invented prices

## North-star upgrades

1. **Suggested comps** — surface comparable sold/ask rows with source labels; refuse silent fabrication
2. **Proposal pack** — one export (numbers + structure + letter) tied to a parcel id
3. **Sensitivity** — show offer band under weak vs strong comps
4. **Agent vs buyer mode** — proposal voice and disclosures match mode

## Rules

- Missing comps → say “no comp” and ask for town inputs; do not fake a market.
- Numbers are starting points; remind attorney/lender review in user-facing copy when shipping templates.
- Prefer extending `offers()` / detail UI over a second scoring system.

Call `product-status`, then `feature-brief`, when scoping a pricing PR.
