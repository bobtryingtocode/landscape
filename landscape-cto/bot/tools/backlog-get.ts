import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";

const KEY = "landscape:eng-backlog";

type Item = {
  id: string;
  title: string;
  priority: "P0" | "P1" | "P2" | "P3";
  status: "todo" | "doing" | "done" | "blocked";
  acceptance: string[];
  notes?: string;
  updatedAt: string;
};

type Doc = { items: Item[]; updatedAt: string };

export default defineTool({
  description: "Read the Landscape CTO engineering backlog from durable host memory.",
  execution: "server",
  effect: "read",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    const doc = (await ctx.host.kv.get(KEY)) as Doc | null;
    return {
      items: doc?.items ?? [],
      updatedAt: doc?.updatedAt ?? null,
      empty: !doc?.items?.length,
    };
  },
});
