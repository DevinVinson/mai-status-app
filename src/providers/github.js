/* GitHub provider.

   Performance: every section is one aliased `search` inside a SINGLE GraphQL
   request, so a refresh is one round trip regardless of how many sections are
   enabled. The token comes from an Agent Server secret (GITHUB_TOKEN and
   friends) or, as a fallback, from the `gh` CLI on the Agent Server host via
   one fixed command. It is held in activation memory only. */

import { attentionFirst } from "./types.js";

// GITHUB_PERSONAL_ACCESS_TOKEN is what the Canvas GitHub MCP integration stores.
export const GITHUB_SECRET_CANDIDATES = ["GITHUB_TOKEN", "GITHUB_PERSONAL_ACCESS_TOKEN", "GH_TOKEN", "GITHUB_PAT", "GITHUB_ACCESS_TOKEN", "github_token"];
const GH_TOKEN_COMMAND = "gh auth token 2>/dev/null";
const GRAPHQL_URL = "https://api.github.com/graphql";
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;

export const SECTION_DEFS = [
  { id: "watched", title: "Watched repositories", description: "Open issues you created in the repositories you watch." },
  { id: "issues", title: "Issues you're in", description: "Open issues you created or commented on." },
  { id: "prs", title: "Your pull requests", description: "Open pull requests you authored." },
  { id: "reviews", title: "Reviewing", description: "Pull requests waiting on your review or that you have reviewed." },
];

export class ProviderSetupError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = "ProviderSetupError";
    this.hint = hint;
  }
}

export function validRepo(name) {
  return REPO_RE.test(String(name ?? "").trim());
}

export function normalizeRepos(list) {
  return [...new Set((list ?? []).map((r) => String(r).trim()).filter(validRepo))];
}

const ISSUE_FIELDS = `
  __typename id number title url state updatedAt createdAt
  author { login }
  repository { nameWithOwner }
  comments(last: 1) { totalCount nodes { author { login } bodyText createdAt } }
  labels(first: 4) { nodes { name color } }`;

const PR_FIELDS = `
  __typename id number title url state isDraft updatedAt createdAt
  author { login }
  repository { nameWithOwner }
  headRefName reviewDecision mergeable
  comments(last: 1) { totalCount nodes { author { login } bodyText createdAt } }
  labels(first: 4) { nodes { name color } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;

// Review threads are the most expensive field; only your own PRs need them.
const PR_THREADS = "reviewThreads(first: 50) { nodes { isResolved } }";

function searchBlock(alias, query, first, { threads = false } = {}) {
  return `${alias}: search(query: ${JSON.stringify(query)}, type: ISSUE, first: ${first}) {
    issueCount
    nodes { ... on Issue { ${ISSUE_FIELDS} } ... on PullRequest { ${PR_FIELDS}${threads ? `\n  ${PR_THREADS}` : ""} } }
  }`;
}

/** One GraphQL document per section group. The groups are fetched in
    parallel, so a refresh takes as long as the slowest group rather than
    the sum of every search. Exported for tests. */
export function buildQueries(cfg) {
  const first = Math.max(5, Math.min(50, Number(cfg.limit) || 25));
  const sections = cfg.sections ?? {};
  const repos = normalizeRepos(cfg.watchedRepos);
  const groups = [];
  const issues = [];
  if (sections.watched !== false && repos.length) {
    issues.push(searchBlock("watched", `is:open is:issue author:@me ${repos.map((r) => `repo:${r}`).join(" ")} sort:updated-desc`, first));
  }
  if (sections.issues !== false) {
    issues.push(searchBlock("issuesCreated", "is:open is:issue author:@me archived:false sort:updated-desc", first));
    issues.push(searchBlock("issuesCommented", "is:open is:issue commenter:@me -author:@me archived:false sort:updated-desc", first));
  }
  if (issues.length) groups.push(issues);
  if (sections.prs !== false) {
    groups.push([searchBlock("prsAuthored", "is:open is:pr author:@me archived:false sort:updated-desc", first, { threads: true })]);
  }
  if (sections.reviews !== false) {
    groups.push([
      searchBlock("reviewRequested", "is:open is:pr review-requested:@me archived:false sort:updated-desc", first),
      searchBlock("reviewedBy", "is:open is:pr reviewed-by:@me -author:@me archived:false sort:updated-desc", first),
    ]);
  }
  return groups.map((blocks, i) => `query StatusDashboard${i} {
  viewer { login }
  rateLimit { remaining limit resetAt cost }
  ${blocks.join("\n  ")}
}`);
}

function ciState(node) {
  const state = node?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state;
  if (!state) return null;
  if (state === "SUCCESS") return "success";
  if (state === "FAILURE" || state === "ERROR") return "failure";
  return "pending";
}

function reviewState(decision) {
  if (decision === "APPROVED") return "approved";
  if (decision === "CHANGES_REQUESTED") return "changes_requested";
  if (decision === "REVIEW_REQUIRED") return "review_required";
  return null;
}

export function toItem(node, reasons, viewer) {
  const isPr = node.__typename === "PullRequest";
  const repo = node.repository?.nameWithOwner ?? "";
  const last = node.comments?.nodes?.[0];
  const threads = node.reviewThreads?.nodes ?? [];
  const item = {
    key: `github:${node.id}`,
    provider: "github",
    kind: isPr ? "pr" : "issue",
    id: node.id,
    number: node.number,
    title: node.title ?? "(untitled)",
    url: node.url,
    ref: `${repo}#${node.number}`,
    container: repo,
    state: isPr && node.isDraft ? "draft" : String(node.state ?? "").toLowerCase(),
    author: node.author?.login ?? "ghost",
    updatedAt: node.updatedAt,
    createdAt: node.createdAt,
    reasons: [...reasons],
    labels: (node.labels?.nodes ?? []).map((l) => ({ name: l.name, color: l.color ? `#${l.color}` : undefined })),
    comments: node.comments?.totalCount ?? 0,
    lastComment: last ? { author: last.author?.login ?? "ghost", text: String(last.bodyText ?? "").slice(0, 280), at: last.createdAt } : null,
    ci: isPr ? ciState(node) : null,
    review: isPr ? reviewState(node.reviewDecision) : null,
    unresolvedThreads: isPr ? threads.filter((t) => t && !t.isResolved).length : 0,
    branch: isPr ? node.headRefName : undefined,
    mergeable: isPr ? node.mergeable : undefined,
    mine: (node.author?.login ?? "") === viewer,
  };
  return withAttention(item, viewer);
}

export function withAttention(item, viewer) {
  let reason = null;
  if (item.kind === "pr" && item.mine && item.state !== "draft") {
    if (item.ci === "failure") reason = "CI failing";
    else if (item.review === "changes_requested") reason = "Changes requested";
    else if (item.unresolvedThreads > 0) reason = `${item.unresolvedThreads} unresolved thread${item.unresolvedThreads === 1 ? "" : "s"}`;
    else if (item.review === "approved" && item.ci !== "pending" && item.mergeable !== "CONFLICTING") reason = "Ready to merge";
  }
  if (item.kind === "pr" && item.mine && item.mergeable === "CONFLICTING" && !reason) reason = "Merge conflicts";
  if (!reason && item.reasons.includes("review-requested")) reason = "Review requested";
  // A reply is not "attention" on its own: old replies would never clear. It
  // is shown as activity, and the store surfaces it while the item is unseen.
  const last = item.lastComment;
  const activity = last && last.author !== viewer && !isBot(last.author) ? `Reply from ${last.author}` : null;
  return { ...item, attention: Boolean(reason), attentionReason: reason, activity };
}

export function isBot(login) {
  return /\[bot\]$|-bot$|^github-actions$|^dependabot|^renovate|^codecov|^vercel|^netlify|^sonarcloud/i.test(String(login ?? ""));
}

function merge(target, nodes, reason, viewer) {
  for (const node of nodes ?? []) {
    if (!node?.id) continue;
    const existing = target.get(node.id);
    if (existing) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
      target.set(node.id, withAttention(existing, viewer));
    } else {
      target.set(node.id, toItem(node, [reason], viewer));
    }
  }
}

/** Turn the GraphQL payload into sections. Exported for tests. */
export function toSections(data, cfg) {
  const viewer = data?.viewer?.login ?? "";
  const sections = cfg.sections ?? {};
  const out = [];
  const watchedIds = new Set();

  if (data.watched) {
    const m = new Map();
    merge(m, data.watched.nodes, "watched", viewer);
    for (const id of m.keys()) watchedIds.add(id);
    out.push({ ...SECTION_DEFS[0], items: attentionFirst([...m.values()]) });
  }
  if (sections.issues !== false && (data.issuesCreated || data.issuesCommented)) {
    const m = new Map();
    merge(m, data.issuesCreated?.nodes, "created", viewer);
    merge(m, data.issuesCommented?.nodes, "commented", viewer);
    for (const id of watchedIds) m.delete(id);
    out.push({ ...SECTION_DEFS[1], items: attentionFirst([...m.values()]) });
  }
  if (sections.prs !== false && data.prsAuthored) {
    const m = new Map();
    merge(m, data.prsAuthored.nodes, "created", viewer);
    out.push({ ...SECTION_DEFS[2], items: attentionFirst([...m.values()]) });
  }
  if (sections.reviews !== false && (data.reviewRequested || data.reviewedBy)) {
    const m = new Map();
    merge(m, data.reviewRequested?.nodes, "review-requested", viewer);
    merge(m, data.reviewedBy?.nodes, "reviewed", viewer);
    out.push({ ...SECTION_DEFS[3], items: attentionFirst([...m.values()]) });
  }
  return out;
}

export async function resolveToken(ctx, cfg, { refresh = false } = {}) {
  const memoKey = `github:token:${cfg.tokenSource}:${cfg.secretName}`;
  if (!refresh && ctx.memo.has(memoKey)) return ctx.memo.get(memoKey);

  let token = "";
  let source = "";
  if (cfg.tokenSource !== "gh") {
    const names = await ctx.agent.listSecretNames();
    const candidates = [cfg.secretName, ...GITHUB_SECRET_CANDIDATES].filter(Boolean);
    const name = candidates.find((n) => names.includes(n));
    if (name) {
      token = await ctx.agent.getSecret(name);
      source = `secret ${name}`;
    }
  }
  if (!token && cfg.tokenSource !== "secret") {
    try {
      const res = await ctx.agent.runFixedCommand(GH_TOKEN_COMMAND, 15);
      const out = res.stdout.trim();
      if (res.exitCode === 0 && /^[A-Za-z0-9_]+$/.test(out)) {
        token = out;
        source = "gh CLI";
      }
    } catch {
      /* gh missing or bash endpoint unavailable */
    }
  }
  if (!token) {
    throw new ProviderSetupError(
      "No GitHub token found.",
      "Add a GITHUB_TOKEN secret in Settings → Secrets (a fine-grained token with read access to issues and pull requests), or run `gh auth login` on the Agent Server machine.",
    );
  }
  const result = { token, source };
  ctx.memo.set(memoKey, result);
  return result;
}

async function graphql(ctx, token, query) {
  const res = await ctx.fetch(GRAPHQL_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
    signal: ctx.signal,
  });
  if (res.status === 401) {
    const err = new ProviderSetupError("GitHub rejected the token (401).", "Update the token secret, then refresh.");
    err.status = 401;
    throw err;
  }
  if (!res.ok) throw new Error(`GitHub API error ${res.status}`);
  const body = await res.json();
  if (body.errors?.length && !body.data) throw new Error(body.errors.map((e) => e.message).join("; "));
  return body.data;
}

function prompts(item) {
  const ref = `${item.ref} (${item.url})`;
  return {
    context: `Load context on GitHub ${item.kind === "pr" ? "pull request" : "issue"} ${ref}: "${item.title}".

Read the description, the full comment history${item.kind === "pr" ? ", review threads, the diff and CI status" : ", linked issues and pull requests"}. Use the GitHub CLI or API with the available GitHub token.

Then give me a short brief: current state, what is blocking it, open questions, and suggested next steps. Do not change code, push, or post anything on GitHub. Wait for my instructions.`,
    fixCi: `CI is failing on pull request ${ref}, branch \`${item.branch}\`.

1. Check out the PR branch.
2. Find the failing checks and read their logs (\`gh pr checks ${item.number} --repo ${item.container}\` and \`gh run view --log-failed\`).
3. Reproduce locally where possible, fix the root cause (don't skip or weaken tests), and run the relevant checks.
4. Commit and push to \`${item.branch}\`.

Finish with a summary of what failed, why, and what you changed.`,
    reviews: `Work through the review feedback on pull request ${ref}, branch \`${item.branch}\`.

1. Check out the PR branch.
2. Fetch every review and unresolved review thread (\`gh api graphql\` for reviewThreads, plus review comments).
3. For each actionable comment, make the change, keeping commits focused. Run the relevant tests.
4. Push to \`${item.branch}\`.

Do NOT reply to or resolve threads on GitHub yourself. Instead, finish with a table: each thread, what you changed (or why you think no change is needed), and a draft reply I can post.`,
    codereview: `/codereview ${item.url}

Review pull request ${ref}: "${item.title}". After the review, walk me through the findings, most important first, and talk them through with me. Do not post comments or approve/request changes on GitHub unless I explicitly ask.`,
    implement: `Work on GitHub issue ${ref}: "${item.title}".

Read the issue and its comments, explore the codebase, and propose a plan first. Once I confirm, implement it on a new branch with tests and open a draft pull request that references the issue.`,
  };
}

export const githubProvider = {
  id: "github",
  label: "GitHub",
  defaults: {
    enabled: true,
    tokenSource: "auto",
    secretName: "GITHUB_TOKEN",
    watchedRepos: [],
    limit: 25,
    sections: { watched: true, issues: true, prs: true, reviews: true },
  },
  isEnabled: (cfg) => cfg?.enabled !== false,

  async load(ctx, cfg) {
    const started = Date.now();
    let { token, source } = await resolveToken(ctx, cfg);
    const queries = buildQueries(cfg);
    const run = (t) => Promise.all(queries.map((q) => graphql(ctx, t, q)));
    let parts;
    try {
      parts = await run(token);
    } catch (error) {
      if (error?.status !== 401) throw error;
      ({ token, source } = await resolveToken(ctx, cfg, { refresh: true }));
      parts = await run(token);
    }
    const data = Object.assign({}, ...parts);
    // rateLimit from the last-finishing query is the most current.
    const rateLimit = parts.map((p) => p?.rateLimit).filter(Boolean).sort((a, b) => a.remaining - b.remaining)[0] ?? null;
    return {
      sections: toSections(data, cfg),
      meta: { viewer: data?.viewer?.login ?? null, rateLimit, tokenSource: source, durationMs: Date.now() - started },
    };
  },

  actions(item) {
    const p = prompts(item);
    const actions = [];
    if (item.kind === "pr") {
      if (item.ci === "failure") actions.push({ id: "fix-ci", label: "Fix CI", type: "conversation", prompt: p.fixCi, title: `Fix CI · ${item.ref}`, primary: true });
      if (item.mine && (item.review === "changes_requested" || item.unresolvedThreads > 0 || item.comments > 0)) {
        actions.push({ id: "address-reviews", label: "Address reviews", type: "conversation", prompt: p.reviews, title: `Reviews · ${item.ref}`, primary: !actions.length });
      }
      actions.push({ id: "codereview", label: "/codereview", type: "conversation", prompt: p.codereview, title: `Code review · ${item.ref}`, primary: !actions.length && item.reasons.includes("review-requested") });
    } else {
      actions.push({ id: "implement", label: "Work on it", type: "conversation", prompt: p.implement, title: `Issue · ${item.ref}` });
    }
    actions.push({ id: "context", label: "Start conversation", type: "conversation", prompt: p.context, title: `Context · ${item.ref}` });
    return actions;
  },

  repoFor: (item) => item.container || null,
};
