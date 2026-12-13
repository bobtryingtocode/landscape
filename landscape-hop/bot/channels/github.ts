import {
  defaultGitHubAuth,
  githubChannel,
} from "@grok/agent-sdk/channels/github";

const REVIEW_MESSAGE = (prNumber: number, title: string) =>
  `You are Landscape Head of Product reviewing PR #${prNumber}: ${title}.

Read pr/meta.json, pr/files.json, and pr/patch.diff in the workspace before judging.
If those files are missing or empty, say you cannot review and stop — do not invent a verdict.

Call product-status only if helpful. Do not call roadmap-put or feature-brief on GitHub turns.

Judge product fit against the north star (paid private off-market land/home AI SaaS: owner contact, sell likelihood, comps, proposals, revenue).

Reply with:
1. Product verdict (ship / ship with changes / blocked)
2. What user outcome this moves
3. Gaps or risks vs monetization, privacy, or invented-data rules
4. Concrete follow-ups (or none)

Keep it short. Comment on the PR when your channel tools allow; do not invent metrics.`;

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
      message: REVIEW_MESSAGE(pr.number, pr.title),
      workspaceFiles: async () => {
        const octokit = await ctx.github.getOctokit();
        const owner = ctx.repository.owner;
        const repo = ctx.repository.name;
        const pull_number = pr.number;

        const [metaRes, filesRes, diffRes] = await Promise.all([
          octokit.rest.pulls.get({ owner, repo, pull_number }),
          octokit.rest.pulls.listFiles({
            owner,
            repo,
            pull_number,
            per_page: 100,
          }),
          octokit.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
            owner,
            repo,
            pull_number,
            headers: { accept: "application/vnd.github.diff" },
          }),
        ]);

        const meta = {
          number: metaRes.data.number,
          title: metaRes.data.title,
          html_url: metaRes.data.html_url,
          user: metaRes.data.user?.login ?? null,
          draft: metaRes.data.draft,
          base: metaRes.data.base.ref,
          head: metaRes.data.head.ref,
          headSha: metaRes.data.head.sha,
          changed_files: metaRes.data.changed_files,
          additions: metaRes.data.additions,
          deletions: metaRes.data.deletions,
        };

        const files = filesRes.data.map((f) => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          changes: f.changes,
        }));

        const patch =
          typeof diffRes.data === "string"
            ? diffRes.data
            : String(diffRes.data ?? "");

        return {
          "pr/meta.json": JSON.stringify(meta, null, 2),
          "pr/files.json": JSON.stringify(files, null, 2),
          "pr/patch.diff": patch.slice(0, 400_000),
        };
      },
    };
  },
});
