import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";

const ROADMAP_KEY = "landscape:roadmap";

type RoadmapItem = {
  id: string;
  title: string;
  outcome: string;
  priority: number;
  status: "now" | "next" | "later" | "done";
  notes?: string;
  updatedAt: string;
};

type RoadmapDoc = {
  items: RoadmapItem[];
  updatedAt: string | null;
};

export default defineTool({
  description: "Read the durable Landscape product roadmap stored for this agent.",
  execution: "server",
  effect: "read",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    const doc = (await ctx.host.kv.get(ROADMAP_KEY)) as RoadmapDoc | null;
    const items = [...(doc?.items ?? [])].sort((a, b) => a.priority - b.priority);
    return {
      items,
      updatedAt: doc?.updatedAt ?? null,
      empty: items.length === 0,
      hint: items.length
        ? null
        : "Roadmap is empty. Call product-status, then roadmap-put with the first revenue and product wedges.",
    };
  },
});
