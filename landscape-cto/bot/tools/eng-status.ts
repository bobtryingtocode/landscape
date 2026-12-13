import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";

const HEALTH_URL = "https://landscape-henna.vercel.app/api/health";

type ConnectionState = {
  ok: boolean;
  why?: string;
  provider?: string;
  note?: string;
  mode?: string;
  webhook?: boolean;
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
    anthropic?: ConnectionState;
  };
  nationwide?: ConnectionState;
  budget?: { monthly?: number; daily?: number };
  checked_at?: string;
};

const STACK = [
  { id: "ui", path: "index.html", role: "Single-file buyer/agent app" },
  { id: "api", path: "api/", role: "Vercel serverless: landscape, health, stripe-webhook" },
  { id: "db", path: "db/schema.sql", role: "Accounts, credits, searches, usage_events" },
  { id: "mobile", path: "mobile/", role: "Capacitor iOS shell" },
  { id: "hop", path: "landscape-hop/", role: "Head of Product Agent SDK bot" },
  { id: "cto", path: "landscape-cto/", role: "CTO Agent SDK bot (this agent)" },
] as const;

const ENG_GAPS = [
  {
    id: "connections-green",
    priority: 1,
    title: "Make /api/health green in production",
    acceptance: [
      "Database, Apify, Resend, Stripe, Anthropic report ok",
      "Nationwide enabled with monthly Apify budget > 0",
      "Stripe webhook secret present",
    ],
  },
  {
    id: "sell-likelihood-depth",
    priority: 2,
    title: "Deepen sellScore vacancy / current-use / ownership path",
    acceptance: [
      "Vacant vs improved and current-use show in sell why-list",
      "Detail UI reflects new reasons without inventing facts",
    ],
  },
  {
    id: "proposal-pack",
    priority: 3,
    title: "Claude proposal pack (comps + offer + letter)",
    acceptance: [
      "ai_proposal returns structured proposal text",
      "Detail page can generate and copy a proposal",
    ],
  },
  {
    id: "paid-gating",
    priority: 4,
    title: "Clear free vs paid surfaces",
    acceptance: [
      "Nationwide + AI require sign-in",
      "Owner health/usage remain owner-only",
    ],
  },
] as const;

async function fetchHealth(): Promise<{
  ok: boolean;
  httpStatus: number;
  health?: HealthPayload;
  error?: string;
}> {
  try {
    const res = await fetch(HEALTH_URL, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    });
    const health = (await res.json()) as HealthPayload;
    return { ok: res.ok || res.status === 503, httpStatus: res.status, health };
  } catch (err) {
    return {
      ok: false,
      httpStatus: 0,
      error: err instanceof Error ? err.message : "health fetch failed",
    };
  }
}

function blockers(health?: HealthPayload): string[] {
  if (!health?.connections) {
    return ["Live /api/health unavailable — cannot claim production readiness."];
  }
  const out: string[] = [];
  const c = health.connections;
  for (const [name, key] of [
    ["database", c.database],
    ["apify", c.apify],
    ["email", c.email],
    ["stripe", c.stripe],
    ["anthropic", c.anthropic],
  ] as const) {
    if (key && !key.ok) out.push(`${name}: ${key.why || "not connected"}`);
  }
  if (c.stripe?.ok && c.stripe.webhook === false) {
    out.push("stripe: webhook secret missing (STRIPE_WEBHOOK_SECRET)");
  }
  if (!health.nationwide?.ok) {
    out.push(health.nationwide?.why || "nationwide off");
  }
  if (!health.budget?.monthly || health.budget.monthly <= 0) {
    out.push("APIFY_MONTHLY_BUDGET_USD unset or zero");
  }
  return out;
}

export default defineTool({
  description:
    "Return Landscape engineering stack map, ranked eng gaps, and live production /api/health blockers.",
  execution: "server",
  effect: "read",
  inputSchema: z.object({
    includeLiveHealth: z
      .boolean()
      .optional()
      .describe("When true (default), fetch production /api/health."),
  }),
  async execute({ includeLiveHealth }) {
    const want = includeLiveHealth !== false;
    const live: {
      ok: boolean;
      httpStatus: number;
      health?: HealthPayload;
      error?: string;
    } = want
      ? await fetchHealth()
      : { ok: false, httpStatus: 0, error: "skipped" };

    const list = blockers(live.health);
    return {
      product: "Landscape",
      role: "CTO",
      appUrl: "https://landscape-henna.vercel.app",
      repo: "bobtryingtocode/landscape",
      peerProductAgent: "landscape-hop",
      stack: STACK,
      engGaps: ENG_GAPS,
      liveHealth: want
        ? {
            fetched: !!live.health,
            httpStatus: live.httpStatus,
            error: live.error ?? null,
            report: live.health ?? null,
          }
        : { fetched: false, httpStatus: 0, error: "skipped", report: null },
      productionBlockers: list,
      productionReady: list.length === 0,
      checkedAt: new Date().toISOString(),
    };
  },
});
