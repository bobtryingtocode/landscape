import { defineEval } from "@grok/agent-sdk/evals";

export default defineEval({
  tags: ["smoke"],
  description: "CTO reads eng-status before advising on production readiness.",
  async test(t) {
    await t.send(
      "What blocks Landscape production from being fully green today? Use tools.",
    );
    t.succeeded();
    t.calledTool("eng-status");
  },
});
