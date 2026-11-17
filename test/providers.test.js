import { describe, expect, it, vi } from "vitest";
import { buildQueries, githubProvider, normalizeRepos, resolveToken, toSections } from "../src/providers/github.js";
import { findLinearServer, linearSections, mcpServersFromSettings, parseMcpIssues, linearProvider } from "../src/providers/linear.js";
import { cronFor, orchestratorPrompt } from "../src/lib/orchestrator.js";
import { graphqlData, issueNode, prNode } from "./fixtures.js";

const cfg = { ...githubProvider.defaults, watchedRepos: ["acme/app"] };

describe("github query", () => {
  it("builds parallel documents with an aliased search per enabled section", () => {
    const queries = buildQueries(cfg);
    expect(queries).toHaveLength(3);
    expect(queries[1]).toContain("reviewThreads");
    expect(queries[2]).not.toContain("reviewThreads");
    const q = queries.join("\n");
    for (const alias of ["watched:", "issuesCreated:", "issuesCommented:", "prsAuthored:", "reviewRequested:", "reviewedBy:"]) {
      expect(q).toContain(alias);
    }
    expect(q).toContain("repo:acme/app");
  });

  it("omits disabled sections and the watched search without repos", () => {
    const q = buildQueries({ ...cfg, watchedRepos: [], sections: { reviews: false } }).join("\n");
    expect(q).not.toContain("watched:");
    expect(q).not.toContain("reviewRequested:");
    expect(q).toContain("prsAuthored:");
  });

  it("drops anything that is not owner/repo, so search text cannot be injected", () => {
    expect(normalizeRepos(["acme/app", "acme/app ", "bad repo", "x/y is:closed", "../etc"])).toEqual(["acme/app"]);
    expect(buildQueries({ ...cfg, watchedRepos: ["a/b is:closed"] }).join("")).not.toContain("is:closed");
  });
});

describe("github sections", () => {
  const sections = toSections(graphqlData(), cfg);
  const byId = Object.fromEntries(sections.map((s) => [s.id, s]));

  it("keeps watched issues out of the general issue section", () => {
    expect(byId.watched.items.map((i) => i.ref)).toEqual(["acme/app#7"]);
    expect(byId.issues.items.map((i) => i.ref)).toEqual(["acme/other#8"]);
  });

  it("flags failing CI on my PR and review requests as needing attention", () => {
    expect(byId.prs.items[0]).toMatchObject({ ci: "failure", attention: true, attentionReason: "CI failing", mine: true });
    expect(byId.reviews.items[0]).toMatchObject({ attentionReason: "Review requested", reasons: ["review-requested"] });
  });

  it("records replies from people as activity, not attention, and ignores bots", () => {
    expect(byId.watched.items[0]).toMatchObject({ activity: "Reply from alice", attention: false });
    const [bot] = toSections({ viewer: { login: "me" }, issuesCreated: { nodes: [issueNode({ comments: { totalCount: 1, nodes: [{ author: { login: "github-actions" }, bodyText: "x", createdAt: "2026-11-11T10:00:00Z" }] } })] } }, { ...cfg, watchedRepos: [] })[0].items;
    expect(bot.activity).toBeNull();
  });

  it("offers Fix CI as the primary action for a failing PR", () => {
    const actions = githubProvider.actions(byId.prs.items[0]);
    expect(actions[0]).toMatchObject({ id: "fix-ci", primary: true });
    expect(actions.map((a) => a.id)).toContain("codereview");
    expect(actions.find((a) => a.id === "codereview").prompt.startsWith("/codereview https://github.com/acme/app/pull/12")).toBe(true);
  });

  it("offers Address reviews when changes are requested", () => {
    const [item] = toSections({ viewer: { login: "me" }, prsAuthored: { nodes: [prNode({ reviewDecision: "CHANGES_REQUESTED" })] } }, cfg)[0].items;
    expect(item.attentionReason).toBe("Changes requested");
    expect(githubProvider.actions(item)[0].id).toBe("address-reviews");
  });

  it("counts unresolved review threads", () => {
    const [item] = toSections({ viewer: { login: "me" }, prsAuthored: { nodes: [prNode({ reviewThreads: { nodes: [{ isResolved: false }, { isResolved: true }] } })] } }, cfg)[0].items;
    expect(item.unresolvedThreads).toBe(1);
  });

  it("gives issues a work-on-it and a context action", () => {
    const [item] = toSections({ viewer: { login: "me" }, issuesCreated: { nodes: [issueNode()] } }, { ...cfg, watchedRepos: [] })[0].items;
    expect(githubProvider.actions(item).map((a) => a.id)).toEqual(["implement", "context"]);
  });
});

describe("github token", () => {
  const agent = (names, value = "tok") => ({
    listSecretNames: vi.fn(async () => names),
    getSecret: vi.fn(async () => value),
    runFixedCommand: vi.fn(async () => ({ exitCode: 0, stdout: "gho_fromcli\n" })),
  });

  it("prefers the configured secret and memoizes it", async () => {
    const ctx = { agent: agent(["GH_TOKEN", "GITHUB_TOKEN"]), memo: new Map() };
    expect(await resolveToken(ctx, cfg)).toEqual({ token: "tok", source: "secret GITHUB_TOKEN" });
    await resolveToken(ctx, cfg);
    expect(ctx.agent.getSecret).toHaveBeenCalledTimes(1);
  });

  it("falls back to the gh CLI with a fixed command", async () => {
    const ctx = { agent: agent([]), memo: new Map() };
    expect(await resolveToken(ctx, cfg)).toEqual({ token: "gho_fromcli", source: "gh CLI" });
    expect(ctx.agent.runFixedCommand).toHaveBeenCalledWith("gh auth token 2>/dev/null", 15);
  });

  it("explains how to set up a token when none is available", async () => {
    const a = agent([]);
    a.runFixedCommand = vi.fn(async () => ({ exitCode: 1, stdout: "" }));
    await expect(resolveToken({ agent: a, memo: new Map() }, cfg)).rejects.toMatchObject({ name: "ProviderSetupError", hint: expect.stringContaining("GITHUB_TOKEN") });
  });
});

describe("linear", () => {
  it("builds sections and de-duplicates across them", () => {
    const issue = (id, extra = {}) => ({ id, identifier: `ENG-${id}`, title: `T${id}`, url: `https://linear.app/x/${id}`, updatedAt: "2026-11-12T00:00:00Z", state: { name: "Todo", type: "unstarted" }, team: { key: "ENG" }, ...extra });
    const sections = linearSections({
      viewer: { assignedIssues: { nodes: [issue(1, { priority: 1, priorityLabel: "Urgent" })] }, createdIssues: { nodes: [issue(1), issue(2)] } },
      subscribed: { nodes: [issue(2), issue(3)] },
    });
    expect(sections.map((s) => s.items.map((i) => i.ref))).toEqual([["ENG-1"], ["ENG-2"], ["ENG-3"]]);
    expect(sections[0].items[0]).toMatchObject({ attention: true, attentionReason: "Urgent" });
    expect(linearProvider.actions(sections[0].items[0]).map((a) => a.id)).toEqual(["implement", "context"]);
  });

  it("finds the Linear MCP server in either settings shape", () => {
    const servers = mcpServersFromSettings({ agent_settings: { mcp_config: { mcpServers: { "linear-mcp": { url: "https://mcp.linear.app/mcp" }, slack: { url: "https://x" } } } } });
    expect(findLinearServer(servers, "")[0]).toBe("linear-mcp");
    expect(findLinearServer(mcpServersFromSettings({ agent_settings: { mcp_config: { work: { url: "https://mcp.linear.app/sse" } } } }), "")[0]).toBe("work");
    expect(findLinearServer({}, "")).toBeNull();
  });

  it("parses MCP tool output in several shapes", () => {
    expect(parseMcpIssues(JSON.stringify([{ identifier: "A-1", title: "x" }]))).toHaveLength(1);
    expect(parseMcpIssues(JSON.stringify({ issues: [{ identifier: "A-1", title: "x" }] }))).toHaveLength(1);
    expect(parseMcpIssues(`Here you go:\n[{"identifier":"A-2","title":"y"}]`)).toHaveLength(1);
    expect(parseMcpIssues("no data")).toBeNull();
  });
});

describe("orchestrator", () => {
  it("maps frequencies to cron", () => {
    expect(cronFor(15)).toBe("*/15 * * * *");
    expect(cronFor(60)).toBe("0 * * * *");
    expect(cronFor(240)).toBe("0 */4 * * *");
  });

  it("points the prompt at the App's files and the chosen channel", () => {
    const p = orchestratorPrompt({ appDir: "/home/me/.openhands/apps/status", notify: "Slack DM", config: { providers: { github: { watchedRepos: ["acme/app"] }, linear: { enabled: false } } } });
    expect(p).toContain("/home/me/.openhands/apps/status");
    expect(p).toContain("via Slack DM");
    expect(p).toContain("acme/app");
    expect(p).toMatch(/never push code/i);
  });
});
