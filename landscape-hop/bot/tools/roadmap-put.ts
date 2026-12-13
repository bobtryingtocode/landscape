import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";

const ROADMAP_KEY = "landscape:roadmap";

const itemSchema = z.object({
  id: z.string().min(1).describe("Stable id, e.g. revenue-plumbing"),
  title: z.string().min(1),
  outcome: z.string().min(1).describe("Measurable done state"),
  priority: z.number().int().min(1).max(99),
  status: z.enum(["now", "next", "later", "done"]),
  notes: z.string().optional(),
});

type RoadmapItem = z.infer<typeof itemSchema> & { updatedAt: string };

type RoadmapDoc = {
  items: RoadmapItem[];
  updatedAt: string;
};

export default defineTool({
  description:
    "Upsert Landscape roadmap items into durable agent memory (replace matching ids; keep others).",
  execution: "server",
  effect: "idempotent",
  inputSchema: z.object({
    items: z.array(itemSchema).min(1).max(20),
    replaceAll: z
      .boolean()
      .optional()
      .describe("When true, replace the entire roadmap with these items."),
  }),
  dryRunResult: ({ items, replaceAll }) => ({
    ok: true,
    dryRun: true,
    replaceAll: replaceAll === true,
    upserted: items.map((i) => i.id),
  }),
  async execute({ items, replaceAll }, ctx) {
    if (ctx.session.channelId === "github") {
      return {
        ok: false,
        dryRun: false,
        error:
          "Roadmap writes are disabled on GitHub review turns. Use the playground as the owner.",
      };
    }
    const now = new Date().toISOString();
    const stamped: RoadmapItem[] = items.map((item) => ({
      ...item,
      updatedAt: now,
    }));


    let nextItems: RoadmapItem[];
    if (replaceAll === true) {
      nextItems = stamped;
    } else {
      const prev = (await ctx.host.kv.get(ROADMAP_KEY)) as RoadmapDoc | null;
      const byId = new Map((prev?.items ?? []).map((i) => [i.id, i]));
      for (const item of stamped) {
        byId.set(item.id, item);
      }
      nextItems = [...byId.values()];
    }

    nextItems.sort((a, b) => a.priority - b.priority);
    const doc: RoadmapDoc = { items: nextItems, updatedAt: now };
    await ctx.host.kv.put(ROADMAP_KEY, doc);

    return {
      ok: true,
      dryRun: false,
      replaceAll: replaceAll === true,
      upserted: stamped.map((i) => i.id),
      items: nextItems,
      updatedAt: now,
    };
  },
});
