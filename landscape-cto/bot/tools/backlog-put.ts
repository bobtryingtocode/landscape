import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";

const KEY = "landscape:eng-backlog";

const itemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  priority: z.enum(["P0", "P1", "P2", "P3"]),
  status: z.enum(["todo", "doing", "done", "blocked"]),
  acceptance: z.array(z.string().min(1)).min(1).max(12),
  notes: z.string().optional(),
});

type Item = z.infer<typeof itemSchema> & { updatedAt: string };
type Doc = { items: Item[]; updatedAt: string };

export default defineTool({
  description:
    "Upsert one Landscape engineering backlog item (P0–P3) into durable host memory.",
  execution: "server",
  effect: "idempotent",
  inputSchema: itemSchema,
  dryRunResult: (input) => ({ ok: true, dryRun: true, id: input.id }),
  async execute(input, ctx) {
    const prev = ((await ctx.host.kv.get(KEY)) as Doc | null) ?? {
      items: [],
      updatedAt: new Date(0).toISOString(),
    };
    const now = new Date().toISOString();
    const nextItem: Item = { ...input, updatedAt: now };
    const others = prev.items.filter((i) => i.id !== input.id);
    const items = [...others, nextItem].sort((a, b) =>
      a.priority.localeCompare(b.priority),
    );
    const doc: Doc = { items, updatedAt: now };
    await ctx.host.kv.put(KEY, doc);
    return { ok: true, id: input.id, items: doc.items, updatedAt: now };
  },
});
