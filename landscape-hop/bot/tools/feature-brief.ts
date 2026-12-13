import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";

const BRIEFS_KEY = "landscape:feature-briefs";

const briefSchema = z.object({
  id: z
    .string()
    .min(1)
    .describe("Stable brief id, e.g. sell-vacancy-signals"),
  title: z.string().min(1),
  problem: z.string().min(1),
  user: z.string().min(1).describe("Who benefits: buyer, agent, owner-ops, etc."),
  outcome: z.string().min(1),
  acceptanceCriteria: z.array(z.string().min(1)).min(1).max(12),
  likelyFiles: z.array(z.string().min(1)).max(20).optional(),
  risks: z.array(z.string().min(1)).max(12).optional(),
  roadmapItemId: z.string().optional(),
  priority: z.enum(["P0", "P1", "P2", "P3"]).optional(),
});

type FeatureBrief = z.infer<typeof briefSchema> & {
  updatedAt: string;
};

type BriefsDoc = {
  briefs: FeatureBrief[];
  updatedAt: string;
};

export default defineTool({
  description:
    "Store or update a shippable Landscape feature brief (problem, acceptance criteria, likely files) for engineering.",
  execution: "server",
  effect: "idempotent",
  inputSchema: briefSchema,
  dryRunResult: (input) => ({
    ok: true,
    dryRun: true,
    id: input.id,
    title: input.title,
  }),
  async execute(input, ctx) {
    if (ctx.session.channelId === "github") {
      return {
        ok: false,
        dryRun: false,
        error:
          "Feature-brief writes are disabled on GitHub review turns. Use the playground as the owner.",
      };
    }
    const now = new Date().toISOString();
    const brief: FeatureBrief = { ...input, updatedAt: now };
    const prev = (await ctx.host.kv.get(BRIEFS_KEY)) as BriefsDoc | null;
    const byId = new Map((prev?.briefs ?? []).map((b) => [b.id, b]));
    byId.set(brief.id, brief);
    const briefs = [...byId.values()].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    const doc: BriefsDoc = { briefs, updatedAt: now };
    await ctx.host.kv.put(BRIEFS_KEY, doc);

    return {
      ok: true,
      dryRun: false,
      brief,
      totalBriefs: briefs.length,
    };
  },
});
