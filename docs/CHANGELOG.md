# Changelog

Plain-language notes for the owner. Newest cycle at the top.

## Cycle 1 — 15 December 2026

**What was reviewed.** The whole repository: the single-page app, the API, billing, the database schema, the iPhone shell, and the two internal agent projects. Production `/api/health` was read once. It is not green.

**What exists.** A working research app for parcels you add yourself or pull in New Hampshire, with deal and sell-likelihood scores, offer ideas, and a letter draft. Sign-in, credits, and Stripe are built and covered by tests. Nationwide records, sign-in email, and Claude are switched off in production until keys are set. Stripe is in test mode.

**What shipped in this cycle.** Not yet. The audit is in `docs/STATE.md`. The ranked list is in `docs/BACKLOG.md`. Decisions waiting on you are in `docs/DECISIONS.md`. The first code changes will be the open-proxy listing fetch, the double credit refund, and the client safety bugs (connections panel, unsafe parcel text, and scoring copy that infers a life stage).

**What was tested.** Not yet this cycle. Existing billing tests need a Postgres URL and were not re-run for the audit.

**What is next.** Fix those three broken or insecure items, with tests, then re-check the app at desktop and phone widths.

**Decisions needed.** See `docs/DECISIONS.md`: live keys and budgets, which price table is official, whether to stay on the current records source, and approval of any legal text.
