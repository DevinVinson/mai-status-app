import { vi } from "vitest";

export function prNode(overrides = {}) {
  return {
    __typename: "PullRequest",
    id: "PR_1",
    number: 12,
    title: "Fix the thing",
    url: "https://github.com/acme/app/pull/12",
    state: "OPEN",
    isDraft: false,
    updatedAt: "2026-11-12T10:00:00Z",
    createdAt: "2026-11-10T10:00:00Z",
    author: { login: "me" },
    repository: { nameWithOwner: "acme/app" },
    headRefName: "fix-thing",
    reviewDecision: null,
    mergeable: "MERGEABLE",
    comments: { totalCount: 0, nodes: [] },
    labels: { nodes: [] },
    reviewThreads: { nodes: [] },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
    ...overrides,
  };
}

export function issueNode(overrides = {}) {
  return {
    __typename: "Issue",
    id: "I_1",
    number: 7,
    title: "Bug report",
    url: "https://github.com/acme/app/issues/7",
    state: "OPEN",
    updatedAt: "2026-11-11T10:00:00Z",
    createdAt: "2026-11-01T10:00:00Z",
    author: { login: "me" },
    repository: { nameWithOwner: "acme/app" },
    comments: { totalCount: 1, nodes: [{ author: { login: "alice" }, bodyText: "Any update?", createdAt: "2026-11-11T10:00:00Z" }] },
    labels: { nodes: [{ name: "bug", color: "d73a4a" }] },
    ...overrides,
  };
}

export function graphqlData() {
  return {
    viewer: { login: "me" },
    rateLimit: { remaining: 4990, limit: 5000, resetAt: "2026-11-12T11:00:00Z", cost: 1 },
    watched: { issueCount: 1, nodes: [issueNode()] },
    issuesCreated: { issueCount: 1, nodes: [issueNode(), issueNode({ id: "I_2", number: 8, title: "Other", repository: { nameWithOwner: "acme/other" } })] },
    issuesCommented: { issueCount: 0, nodes: [] },
    prsAuthored: { issueCount: 1, nodes: [prNode({ commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] } })] },
    reviewRequested: { issueCount: 1, nodes: [prNode({ id: "PR_2", number: 30, author: { login: "bob" }, url: "https://github.com/acme/app/pull/30" })] },
    reviewedBy: { issueCount: 0, nodes: [] },
  };
}

/** Fake Agent Server behind host.agentServer.request. */
export function fakeServer({ secrets = { GITHUB_TOKEN: "ghp_test" }, files = {}, settings = {}, failDownload = false } = {}) {
  const calls = [];
  const written = {};
  const request = vi.fn(async ({ method = "GET", path, body, headers }) => {
    calls.push({ method, path, body, headers });
    const url = new URL(path, "http://agent");
    if (path === "/api/file/home") return { home: "/home/me" };
    if (url.pathname === "/api/file/download") {
      if (failDownload) throw Object.assign(new Error("boom"), { status: 500 });
      const p = url.searchParams.get("path");
      if (p in written) return written[p];
      if (p in files) return files[p];
      throw Object.assign(new Error("404 Not Found"), { status: 404 });
    }
    if (url.pathname === "/api/file/upload") {
      const p = url.searchParams.get("path");
      // jsdom's File has no .text(); FileReader works in every environment.
      const text = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsText(body.get("file"));
      });
      written[p] = JSON.parse(text);
      return { success: true };
    }
    if (path === "/api/settings/secrets") return { secrets: Object.keys(secrets).map((name) => ({ name })) };
    if (path.startsWith("/api/settings/secrets/")) {
      const name = decodeURIComponent(path.split("/").pop());
      if (!(name in secrets)) throw Object.assign(new Error("404"), { status: 404 });
      return secrets[name];
    }
    if (path === "/api/settings") return settings;
    if (path === "/api/agent-profiles") return { profiles: [{ id: "prof-1" }], active_agent_profile_id: "prof-1" };
    if (path === "/api/workspaces") return { workspaces: [{ id: "w", name: "app", path: "/code/app" }] };
    if (path === "/api/conversations" && method === "POST") return { id: "conv-123" };
    if (path.startsWith("/api/conversations/") && method === "PATCH") return {};
    if (path === "/api/bash/execute_bash_command") return { exit_code: 1, stdout: "" };
    if (path.startsWith("/api/automation/v1")) return { automations: [] };
    throw new Error(`Unexpected request ${method} ${path}`);
  });
  return { request, calls, written };
}

export function githubFetch(data = graphqlData(), status = 200) {
  return vi.fn(async (url, init) => ({
    status,
    ok: status >= 200 && status < 300,
    url,
    init,
    json: async () => ({ data }),
  }));
}

export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

export const flush = () => new Promise((r) => setTimeout(r, 0));
