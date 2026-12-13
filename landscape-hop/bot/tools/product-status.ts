import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";

const HEALTH_URL = "https://landscape-henna.vercel.app/api/health";

type ConnectionState = {
  ok: boolean;
  why?: string;
  provider?: string;
  note?: string;
};

type HealthPayload = {
  ok?: boolean;
  env?: string;
  build?: { commit?: string; branch?: string; repo?: string };
  connections?: {
    database?: ConnectionState;
    apify?: ConnectionState;
    email?: ConnectionState;
    stripe?: ConnectionState;
  };
  nationwide?: ConnectionState;
  budget?: { monthly?: number; daily?: number };
  checked_at?: string;
};

const CAPABILITIES = [
  {
    id: "search-nh",
    label: "New Hampshire parcel + owner search",
    status: "shipped",
    notes: "GRANIT parcels + town Vision/VGSI assessor cards; free path without Apify.",
  },
  {
    id: "search-nationwide",
    label: "Nationwide off-market candidate search",
    status: "shipped_gated",
    notes:
      "Apify county/tax-roll export; credits + NATIONWIDE_ENABLED + APIFY_TOKEN required in production.",
  },
  {
    id: "owner-of-record",
    label: "Owner of record name + mailing contact",
    status: "shipped",
    notes: "Public-record owner fields for purchase inquiries; refresh actor for out-of-state addresses.",
  },
  {
    id: "deal-score",
    label: "Deal / price score vs comps",
    status: "shipped",
    notes: "Client dealScore; town $/acre or $/sq ft comps; flags when comps missing.",
  },
  {
    id: "sell-likelihood",
    label: "Likelihood to sell",
    status: "partial",
    notes:
      "sellScore uses how_acquired, hold years, absentee mail, tax delinquency, listed/DOM. Vacancy and current-use signals need deepening.",
  },
  {
    id: "offers-proposals",
    label: "Creative offers + Claude brief/letter/proposal",
    status: "shipped",
    notes: "Rule-based offer structures; Claude ai_brief, ai_letter, and ai_proposal with plan daily caps.",
  },
  {
    id: "auth-private",
    label: "Email code sign-in (private sessions)",
    status: "shipped_gated",
    notes: "Resend codes; owner fallback code-in-app when RESEND_API_KEY missing.",
  },
  {
    id: "monetization",
    label: "Credits + Stripe subscriptions",
    status: "shipped_gated",
    notes: "PLANS in api/_lib.js; needs STRIPE_SECRET_KEY + webhook secret live to collect revenue.",
  },
  {
    id: "mobile",
    label: "iOS Capacitor shell",
    status: "shipped",
    notes: "mobile/ wrapper; deep-link sign-in and checkout return.",
  },
] as const;

const NORTH_STAR_GAPS = [
  {
    id: "revenue-plumbing",
    priority: 1,
    title: "Turn on paid collection in production",
    outcome: "Stripe checkout and webhooks live; Resend delivers customer codes; Apify + nationwide + budgets on.",
  },
  {
    id: "private-paid-gating",
    priority: 2,
    title: "Clarify free vs paid private surfaces",
    outcome: "Nationwide owner data and AI assists clearly gated; free NH/demo path remains a funnel.",
  },
  {
    id: "sell-likelihood-depth",
    priority: 3,
    title: "Deepen vacancy, use-today, and ownership-path signals",
    outcome: "Sell score reflects vacant vs occupied/use, inheritance/trust/LLC path, and absentee strength with explainable reasons.",
  },
  {
    id: "pricing-proposals",
    priority: 4,
    title: "Deeper comps and exportable offer proposals",
    outcome: "Suggested comps + proposal pack (numbers + letter) ready to send; no invented prices.",
  },
  {
    id: "growth-packaging",
    priority: 5,
    title: "Buyer vs agent packaging and activation",
    outcome: "Plan names, limits, and first-run flows match who pays and what they finish in session one.",
  },
] as const;

async function fetchHealth(): Promise<{
  ok: boolean;
  error?: string;
  health?: HealthPayload;
}> {
  try {
    const res = await fetch(HEALTH_URL, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      return { ok: false, error: `health HTTP ${res.status}` };
    }
    const health = (await res.json()) as HealthPayload;
    return { ok: true, health };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "health fetch failed",
    };
  }
}

function monetizationBlockers(health?: HealthPayload): string[] {
  if (!health?.connections) {
    return [
      "Live /api/health unavailable — verify Stripe, Resend, Apify, and NATIONWIDE_ENABLED in Vercel before claiming revenue readiness.",
    ];
  }
  const blockers: string[] = [];
  const { connections, nationwide, budget } = health;
  if (!connections.stripe?.ok) {
    blockers.push(connections.stripe?.why || "Stripe is not connected — purchases are off.");
  }
  if (!connections.email?.ok) {
    blockers.push(connections.email?.why || "Resend is not connected — customer sign-in email is off.");
  }
  if (!connections.apify?.ok) {
    blockers.push(connections.apify?.why || "Apify token missing — nationwide owner search is off.");
  }
  if (!nationwide?.ok) {
    blockers.push(nationwide?.why || "Nationwide search is not enabled in this environment.");
  }
  if (!budget?.monthly || budget.monthly <= 0) {
    blockers.push("Monthly Apify budget is unset or zero — set APIFY_MONTHLY_BUDGET_USD for production.");
  }
  return blockers;
}

export default defineTool({
  description:
    "Return Landscape's current product capability map, north-star gaps, and live production health blockers for the paid SaaS path.",
  execution: "server",
  effect: "read",
  inputSchema: z.object({
    includeLiveHealth: z
      .boolean()
      .optional()
      .describe("When true (default), fetch production /api/health."),
  }),
  async execute({ includeLiveHealth }) {
    const wantHealth = includeLiveHealth !== false;
    const live = wantHealth
      ? await fetchHealth()
      : { ok: false, error: "skipped" as string | undefined };

    const blockers = monetizationBlockers(live.health);
    return {
      product: "Landscape",
      appUrl: "https://landscape-henna.vercel.app",
      repo: "bobtryingtocode/landscape",
      northStar:
        "Profitable paid private land & home AI SaaS: off-market search + owner contact, sell likelihood, comps, pricing analytics, offer proposals.",
      capabilities: CAPABILITIES,
      northStarGaps: NORTH_STAR_GAPS,
      liveHealth: wantHealth
        ? {
            fetched: live.ok,
            error: live.error ?? null,
            report: live.health ?? null,
          }
        : { fetched: false, error: "skipped", report: null },
      monetizationBlockers: blockers,
      revenueReady: blockers.length === 0,
      checkedAt: new Date().toISOString(),
    };
  },
});
