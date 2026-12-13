import { defineEval } from "@grok/agent-sdk/evals";

export default defineEval({
  tags: ["smoke"],
  description: "HoP reads product-status before advising on monetization readiness.",
  async test(t) {
    await t.send(
      "Are we ready to collect paid revenue on Landscape production today? Use tools.",
    );
    t.succeeded();
    t.calledTool("product-status");
  },
});
