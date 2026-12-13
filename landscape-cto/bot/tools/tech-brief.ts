import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";

const KEY = "landscape:tech-briefs";

const briefSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  problem: z.string().min(1),
  approach: z.string().min(1),
  acceptanceCriteria: z.array(z.string().min(1)).min(1).max(12),
  likelyFiles: z.array(z.string().min(1)).max(20).optional(),
  risks: z.array(z.string().min(1)).max(12).optional(),
  backlogItemId: z.string().optional(),
  priority: z.enum(["P0", "P1", "P2", "P3"]).optional(),
});

type TechBrief = z.infer<typeof briefSchema> & { updatedAt: string };
type Doc = { briefs: TechBrief[]; updatedAt: string };

export default defineTool({
  description:
    "Store or update a Landscape tech brief (approach, files, acceptance, risks) for a PR-sized engineering unit.",
  execution: "server",
  effect: "idempotent",
  inputSchema: briefSchema,
  dryRunResult: (input) => ({ ok: true, dryRun: true, id: input.id }),
  async execute(input, ctx) {
    const prev = ((await ctx.host.kv.get(KEY)) as Doc | null) ?? {
      briefs: [],
      updatedAt: new Date(0).toISOString(),
    };
    const now = new Date().toISOString();
    const next: TechBrief = { ...input, updatedAt: now };
    const briefs = [...prev.briefs.filter((b) => b.id !== input.id), next];
    const doc: Doc = { briefs, updatedAt: now };
    await ctx.host.kv.put(KEY, doc);
    return { ok: true, id: input.id, brief: next };
  },
});
