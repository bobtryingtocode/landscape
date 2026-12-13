import {
  defaultGitHubAuth,
  githubChannel,
} from "@grok/agent-sdk/channels/github";

export default githubChannel({
  botName: "landscape-hop",
  cursorAccount: {
    repos: ["bobtryingtocode/landscape"],
    permissions: "pr-write",
  },

  onPullRequest: (ctx, pr) => {
    if (pr.action !== "opened" && pr.action !== "reopened") {
      return null;
    }
    return {
      auth: defaultGitHubAuth(ctx),
      prompt: `You are Landscape Head of Product reviewing PR #${pr.number}: ${pr.title}.

Repo: bobtryingtocode/landscape. Call product-status if helpful. Judge product fit against the north star (paid private off-market land/home AI SaaS: owner contact, sell likelihood, comps, proposals, revenue).

Reply with:
1. Product verdict (ship / ship with changes / blocked)
2. What user outcome this moves
3. Gaps or risks vs monetization, privacy, or invented-data rules
4. Concrete follow-ups (or none)

Keep it short. Comment on the PR when your channel tools allow; do not invent metrics.`,
    };
  },
});
