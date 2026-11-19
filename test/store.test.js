import { describe, expect, it, vi } from "vitest";
import { createStore } from "../src/store.js";
import { createAgent } from "../src/lib/agent.js";
import { createLocalCache } from "../src/lib/cache.js";
import { PROVIDERS } from "../src/providers/index.js";
import { fakeServer, githubFetch, graphqlData, memoryStorage, prNode } from "./fixtures.js";

function setup({ server = fakeServer(), fetchImpl = githubFetch(), storage = memoryStorage(), now } = {}) {
  const agent = createAgent({ agentServer: { request: server.request } });
  const cache = createLocalCache("b1", storage);
  const store = createStore({ agent, cache, providers: PROVIDERS, fetchImpl, ...(now ? { now } : {}) });
  return { store, server, fetchImpl, storage, cache };
}

describe("store refresh", () => {
  it("loads GitHub with parallel GraphQL requests and treats the first load as the seen baseline", async () => {
    const { store, fetchImpl } = setup();
    await store.load();
    await store.refresh("github");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://api.github.com/graphql");
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe("Bearer ghp_test");
    const r = store.state.results.github;
    expect(r.status).toBe("ready");
    expect(r.meta.tokenSource).toBe("secret GITHUB_TOKEN");
    const items = r.sections.flatMap((s) => s.items);
    expect(items.some((i) => store.isNew(i))).toBe(false);
  });

  it("marks items updated after the baseline as new, until seen", async () => {
    let data = graphqlData();
    const fetchImpl = vi.fn(async () => ({ status: 200, ok: true, json: async () => ({ data }) }));
    const { store } = setup({ fetchImpl });
    await store.load();
    await store.refresh("github");
    data = { ...graphqlData(), prsAuthored: { nodes: [prNode({ updatedAt: "2026-11-12T12:00:00Z" })] } };
    await store.refresh("github", { force: true });
    const pr = store.state.results.github.sections.find((s) => s.id === "prs").items[0];
    expect(store.isNew(pr)).toBe(true);
    store.markSeen(pr);
    expect(store.isNew(pr)).toBe(false);
  });

  it("skips refetching fresh data and dedupes concurrent refreshes", async () => {
    const { store, fetchImpl } = setup();
    await store.load();
    await Promise.all([store.refresh("github"), store.refresh("github")]);
    await store.refresh("github");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("keeps showing old data when a refresh fails", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ data: graphqlData() }) })
      .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ data: graphqlData() }) })
      .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ data: graphqlData() }) })
      .mockResolvedValue({ status: 502, ok: false, json: async () => ({}) });
    const { store } = setup({ fetchImpl });
    await store.load();
    await store.refresh("github");
    await store.refresh("github", { force: true });
    const r = store.state.results.github;
    expect(r.status).toBe("error");
    expect(r.error).toContain("502");
    expect(r.sections.length).toBeGreaterThan(0);
  });

  it("paints cached results from the previous session before any network call", async () => {
    const storage = memoryStorage();
    const first = setup({ storage });
    await first.store.load();
    await first.store.refresh("github");
    const second = setup({ storage, fetchImpl: vi.fn() });
    expect(second.store.state.results.github.status).toBe("cached");
    expect(second.store.state.results.github.sections.length).toBeGreaterThan(0);
  });

  it("surfaces setup guidance when no token exists", async () => {
    const { store } = setup({ server: fakeServer({ secrets: {} }) });
    await store.load();
    await store.refresh("github");
    expect(store.state.results.github).toMatchObject({ status: "error", setup: true, hint: expect.stringContaining("GITHUB_TOKEN") });
  });
});

describe("store persistence", () => {
  it("restores durable state from the Agent Server", async () => {
    const server = fakeServer({
      files: { "/home/me/.openhands/apps/status/state.json": { updatedAt: 5, todos: [{ id: "t1", title: "Saved", status: "doing", order: 1 }], config: { providers: { github: { watchedRepos: ["acme/app"] } } } } },
    });
    const { store } = setup({ server });
    await store.load();
    expect(store.state.todos[0].title).toBe("Saved");
    expect(store.state.config.providers.github.watchedRepos).toEqual(["acme/app"]);
    expect(store.state.config.providers.github.limit).toBe(25);
  });

  it("writes todos to the Agent Server (debounced) and to the browser cache", async () => {
    const { store, server, cache } = setup();
    await store.load();
    store.addTodo({ title: "Ship it" });
    expect(cache.get("state").todos[0].title).toBe("Ship it");
    expect(server.written["/home/me/.openhands/apps/status/state.json"]).toBeUndefined();
    await new Promise((r) => setTimeout(r, 700));
    expect(server.written["/home/me/.openhands/apps/status/state.json"].todos[0].title).toBe("Ship it");
  });

  it("falls back to browser-only saving when the Agent Server read fails", async () => {
    const { store } = setup({ server: fakeServer({ failDownload: true }) });
    await store.load();
    expect(store.state.persist.status).toBe("error");
    expect(store.state.loaded).toBe(true);
  });
});

describe("todos", () => {
  it("adds, moves between lanes and reorders", async () => {
    let t = 1000;
    const { store } = setup({ now: () => (t += 10) });
    await store.load();
    const a = store.addTodo({ title: "A" });
    const b = store.addTodo({ title: "B" });
    expect(store.addTodo({ title: "   " })).toBeNull();
    store.moveTodo(b.id, "todo", a.id);
    const order = store.state.todos.filter((x) => x.status === "todo").sort((x, y) => x.order - y.order).map((x) => x.title);
    expect(order).toEqual(["B", "A"]);
    store.moveTodo(a.id, "done");
    expect(store.state.todos.find((x) => x.id === a.id)).toMatchObject({ status: "done", completedAt: expect.any(Number) });
    store.clearDone();
    expect(store.state.todos.map((x) => x.title)).toEqual(["B"]);
  });

  it("links a todo to an item and does not duplicate it", async () => {
    const { store } = setup();
    await store.load();
    const item = { key: "github:PR_1", title: "Fix", url: "u", ref: "acme/app#12", provider: "github", kind: "pr" };
    const one = store.todoFromItem(item);
    const two = store.todoFromItem(item);
    expect(one.id).toBe(two.id);
    expect(one.link.ref).toBe("acme/app#12");
  });
});

describe("conversations", () => {
  it("starts from the active agent profile in the matching workspace", async () => {
    const { store, server } = setup();
    await store.load();
    await store.refresh("github");
    const pr = store.state.results.github.sections.find((s) => s.id === "prs").items[0];
    const action = store.providers[0].actions(pr).find((a) => a.id === "fix-ci");
    const id = await store.launch(pr, action);
    expect(id).toBe("conv-123");
    const create = server.calls.find((c) => c.path === "/api/conversations" && c.method === "POST");
    expect(create.body).toMatchObject({
      agent_profile_id: "prof-1",
      workspace: { kind: "LocalWorkspace", working_dir: "/code/app" },
      worktree: true,
      initial_message: { role: "user", run: true },
      tags: { source: "status-app", statusaction: "fix-ci", statusref: "acme/app#12" },
    });
    expect(create.body.initial_message.content[0].text).toContain("fix-thing");
    expect(store.state.launches[pr.key][0]).toMatchObject({ id: "conv-123", action: "fix-ci" });
  });

  it("uses an explicit repository mapping over workspace matching", async () => {
    const { store } = setup();
    await store.load();
    store.updateConfig({ workspaces: { repoPaths: { "acme/app": "/src/acme-app" } } });
    expect(await store.workspaceFor("acme/app")).toEqual({ dir: "/src/acme-app", worktree: true });
    expect(await store.workspaceFor("other/thing")).toEqual({ dir: "", worktree: false });
  });
});

describe("ignored PRs", () => {
  it("persists ignoring through refresh, cache and server reload, and restores activity", async () => {
    const { store, server, storage, cache } = setup();
    await store.load();
    await store.refresh("github");
    const pr = store.state.results.github.sections.find((s) => s.id === "prs").items[0];
    store.setIgnored(pr, true);
    expect(store.isIgnored(pr)).toBe(true);
    expect(store.visibleSections("github").flatMap((s) => s.items).some((i) => i.key === pr.key)).toBe(false);
    expect(cache.get("state").ignored[pr.key].url).toBe(pr.url);
    await store.refresh("github", { force: true });
    expect(store.isIgnored(pr)).toBe(true);
    expect(store.isNew({ ...pr, updatedAt: "2099-01-01" })).toBe(false);
    const cached = setup({ storage });
    expect(cached.store.isIgnored(pr)).toBe(true);
    store.flush();
    await new Promise((r) => setTimeout(r, 50));
    const restored = setup({ server });
    await restored.store.load();
    expect(restored.store.isIgnored(pr)).toBe(true);
    restored.store.setIgnored(pr, false);
    expect(restored.store.isIgnored(pr)).toBe(false);
    expect(restored.store.isNew({ ...pr, updatedAt: "2099-01-01" })).toBe(true);
    const issue = { ...pr, key: "issue", kind: "issue" };
    store.setIgnored(issue, true);
    expect(store.isIgnored(issue)).toBe(false);
    for (const current of [store, cached.store, restored.store]) current.dispose();
  });
});
