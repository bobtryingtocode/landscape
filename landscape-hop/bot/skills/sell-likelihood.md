# Sell likelihood (vacancy, ownership path, use today)

Use when improving or explaining how Landscape scores whether an owner is likely to sell.

## Signals already in `sellScore` (client)

- How acquired: inherit, trust, family transfer, LLC/investor, purchase
- Years held (long hold vs flip)
- Absentee mailing vs property situs
- Tax delinquent / lien
- Listed vs off-market; days on market when listed

## Gaps to deepen toward the north star

- **Vacancy** — vacant land vs improved; unoccupied dwelling heuristics from records/use codes (never invent occupancy)
- **Use today** — farm/forest/current-use, residential, commercial, LLC hold
- **Ownership path quality** — estate/probate hints, $0 deeds, rapid LLC churn
- **Explainability** — every point needs a human reason string; Claude briefs must ground in those reasons only

## Product rules

- Do not claim owner intent. Score *situational likelihood* from public-record signals.
- Prefer additive, documented factors over opaque model-only scores.
- When proposing a PR, name fields on the parcel object and acceptance tests with fixture parcels.

Store a `feature-brief` before asking engineering to change scoring.
