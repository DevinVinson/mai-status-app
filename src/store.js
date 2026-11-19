/* The App's single source of truth, scoped to one activation.

   Speed comes from three layers:
   1. Memory: the store outlives page mounts, so tab switches (which Canvas
      implements as remounts) render instantly.
   2. Browser cache: the last results and settings are mirrored to
      localStorage and painted on first mount before any network call.
   3. Stale-while-revalidate: providers refresh in the background only when
      their data is older than `staleMinutes`, and periodically while the tab
      is visible. Old data stays on screen while a refresh runs.

   Durable state (settings, todos, seen markers) lives on the Agent Server in
   ~/.openhands/apps/status/state.json so it follows the user across browsers
   and is readable by agents and the orchestrator automation. */

import { debounce } from "./lib/cache.js";
import { ProviderSetupError } from "./providers/github.js";

export const TODO_STATUSES = ["todo", "doing", "done"];
const STATE_FILE = "state.json";
const SNAPSHOT_FILE = "snapshot.json";

const isPlain = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

export function deepMerge(base, patch) {
  if (!isPlain(base) || !isPlain(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = isPlain(v) && isPlain(base[k]) ? deepMerge(base[k], v) : v;
  return out;
}

export function defaultConfig(providers) {
  return {
    version: 1,
    providers: Object.fromEntries(providers.map((p) => [p.id, structuredClone(p.defaults)])),
    refresh: { intervalMinutes: 5, staleMinutes: 2 },
    workspaces: { defaultDir: "", repoPaths: {}, useWorktree: true },
    todos: { view: "list", showOnOverview: true, overviewTitle: "Today", overviewLimit: 8, overviewInclude: "open" },
    orchestrator: { automationId: null, everyMinutes: 30, notify: "" },
  };
}

let idCounter = 0;
const newId = () => `${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createStore({ agent, cache, providers, fetchImpl = (...a) => globalThis.fetch(...a), now = () => Date.now() }) {
  const listeners = new Set();
  const memo = new Map();
  const inflight = new Map();
  const controllers = new Set();
  let disposed = false;

  const cachedState = cache.get("state");
  const cachedResults = cache.get("results") ?? {};
  let state = {
    loaded: false,
    config: deepMerge(defaultConfig(providers), cachedState?.config ?? {}),
    todos: Array.isArray(cachedState?.todos) ? cachedState.todos : [],
    seen: cachedState?.seen ?? {},
    baseline: cachedState?.baseline ?? {},
    launches: cachedState?.launches ?? {},
    ignored: cachedState?.ignored ?? {},
    updatedAt: cachedState?.updatedAt ?? 0,
    results: Object.fromEntries(
      providers.map((p) => [p.id, cachedResults[p.id] ? { ...cachedResults[p.id], status: "cached" } : { status: "idle", sections: [] }]),
    ),
    persist: { status: "idle", error: null },
    toast: null,
  };

  const emit = () => {
    if (disposed) return;
    for (const fn of listeners) fn(state);
  };
  const set = (patch) => {
    state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
    emit();
  };

  /* ------------------------------------------------------- persistence */

  const durable = () => ({
    version: 1,
    updatedAt: state.updatedAt,
    config: state.config,
    todos: state.todos,
    seen: state.seen,
    baseline: state.baseline,
    launches: state.launches,
    ignored: state.ignored,
  });

  const writeServer = debounce(async () => {
    set({ persist: { status: "saving", error: null } });
    try {
      await agent.writeJson(STATE_FILE, durable());
      set({ persist: { status: "saved", error: null } });
    } catch (error) {
      set({ persist: { status: "error", error: `Saved in this browser only: ${error?.message ?? error}` } });
    }
  }, 600);

  function commit(patch) {
    set((s) => ({ ...(typeof patch === "function" ? patch(s) : patch), updatedAt: now() }));
    cache.set("state", durable());
    writeServer();
  }

  const writeSnapshot = debounce(() => {
    const snapshot = {
      generatedAt: new Date(now()).toISOString(),
      note: "Written by the Status App after each refresh. Read-only for agents.",
      providers: Object.fromEntries(
        Object.entries(state.results).map(([id, r]) => [
          id,
          {
            fetchedAt: r.fetchedAt ? new Date(r.fetchedAt).toISOString() : null,
            error: r.error ?? null,
            sections: (r.sections ?? []).map((sec) => ({
              id: sec.id,
              title: sec.title,
              items: sec.items.filter((i) => !isIgnored(i)).map((i) => ({
                ref: i.ref, title: i.title, url: i.url, kind: i.kind, state: i.state,
                ci: i.ci ?? null, review: i.review ?? null, attention: i.attentionReason ?? null,
                reasons: i.reasons, updatedAt: i.updatedAt, isNew: isNew(i),
              })),
            })),
          },
        ]),
      ),
      todos: state.todos.filter((t) => t.status !== "done").map((t) => ({ title: t.title, status: t.status, link: t.link?.url ?? null })),
    };
    agent.writeJson(SNAPSHOT_FILE, snapshot).catch(() => {});
  }, 4000);

  async function load() {
    try {
      const server = await agent.readJson(STATE_FILE, null);
      if (disposed) return;
      if (server && (server.updatedAt ?? 0) >= state.updatedAt) {
        set({
          config: deepMerge(defaultConfig(providers), server.config ?? {}),
          todos: Array.isArray(server.todos) ? server.todos : [],
          seen: server.seen ?? {},
          baseline: server.baseline ?? {},
          launches: server.launches ?? {},
          ignored: server.ignored ?? {},
          updatedAt: server.updatedAt ?? 0,
        });
        cache.set("state", durable());
      } else if (state.updatedAt > (server?.updatedAt ?? 0)) {
        writeServer();
      }
      set({ loaded: true, persist: { status: "saved", error: null } });
    } catch (error) {
      set({ loaded: true, persist: { status: "error", error: `Saved in this browser only: ${error?.message ?? error}` } });
    }
  }

  /* ----------------------------------------------------- new activity */

  function isIgnored(item) {
    return item.provider === "github" && item.kind === "pr" && Boolean(state.ignored[item.key]);
  }

  function setIgnored(item, ignored) {
    if (item.provider !== "github" || item.kind !== "pr") return;
    commit((s) => {
      const next = { ...s.ignored };
      if (ignored) next[item.key] = { url: item.url, ref: item.ref };
      else delete next[item.key];
      return { ignored: next };
    });
    writeSnapshot();
  }

  function visibleSections(id) {
    return (state.results[id]?.sections ?? []).map((section) => ({
      ...section, items: section.items.filter((item) => !isIgnored(item)),
    }));
  }

  function isNew(item) {
    if (isIgnored(item)) return false;
    if (!state.baseline[item.provider]) return false;
    const seenAt = state.seen[item.key];
    return !seenAt || String(item.updatedAt) > String(seenAt);
  }

  function pruneSeen(seen, results) {
    const live = new Set();
    for (const r of Object.values(results)) for (const s of r.sections ?? []) for (const i of s.items) live.add(i.key);
    return Object.fromEntries(Object.entries(seen).filter(([k]) => live.has(k)));
  }

  function markSeen(items) {
    const list = Array.isArray(items) ? items : [items];
    commit((s) => {
      const seen = { ...s.seen };
      for (const i of list) seen[i.key] = i.updatedAt;
      return { seen };
    });
  }

  /* ---------------------------------------------------------- refresh */

  function providerConfig(id) {
    return state.config.providers?.[id] ?? {};
  }

  function enabledProviders() {
    return providers.filter((p) => p.isEnabled(providerConfig(p.id)));
  }

  function refresh(id, { force = false } = {}) {
    const provider = providers.find((p) => p.id === id);
    if (!provider || disposed) return Promise.resolve();
    if (inflight.has(id)) return inflight.get(id);
    const current = state.results[id];
    const staleMs = (Number(state.config.refresh?.staleMinutes) || 2) * 60_000;
    if (!force && current?.fetchedAt && now() - current.fetchedAt < staleMs && current.status !== "error") {
      return Promise.resolve();
    }
    const controller = new AbortController();
    controllers.add(controller);
    set((s) => ({ results: { ...s.results, [id]: { ...s.results[id], status: "loading" } } }));

    const run = (async () => {
      try {
        const cfg = providerConfig(id);
        const { sections, meta } = await provider.load({ agent, signal: controller.signal, memo, fetch: fetchImpl }, cfg);
        if (disposed || controller.signal.aborted) return;
        const result = { status: "ready", sections, meta: meta ?? {}, fetchedAt: now(), error: null, hint: null };
        set((s) => ({ results: { ...s.results, [id]: result } }));
        cache.set("results", Object.fromEntries(Object.entries(state.results).map(([k, v]) => [k, { ...v, status: "cached" }])));

        if (!state.baseline[id]) {
          // First successful load: everything already present counts as seen,
          // so "new" only ever means new since the user started using Status.
          const seen = { ...state.seen };
          for (const s of sections) for (const i of s.items) seen[i.key] = i.updatedAt;
          commit((s) => ({ seen, baseline: { ...s.baseline, [id]: true } }));
        } else {
          const pruned = pruneSeen(state.seen, state.results);
          if (Object.keys(pruned).length !== Object.keys(state.seen).length) commit({ seen: pruned });
        }
        writeSnapshot();
      } catch (error) {
        if (disposed || controller.signal.aborted) return;
        set((s) => ({
          results: {
            ...s.results,
            [id]: {
              ...s.results[id],
              status: "error",
              error: error?.message ?? String(error),
              hint: error instanceof ProviderSetupError || error?.hint ? error.hint : null,
              setup: error instanceof ProviderSetupError || Boolean(error?.hint),
              failedAt: now(),
            },
          },
        }));
      } finally {
        controllers.delete(controller);
        inflight.delete(id);
      }
    })();
    inflight.set(id, run);
    return run;
  }

  function refreshAll(options) {
    return Promise.all(enabledProviders().map((p) => refresh(p.id, options)));
  }

  function startAutoRefresh(doc = globalThis.document) {
    const tick = () => {
      if (doc?.visibilityState === "hidden") return;
      const intervalMs = (Number(state.config.refresh?.intervalMinutes) || 5) * 60_000;
      for (const p of enabledProviders()) {
        const r = state.results[p.id];
        if (!r?.fetchedAt || now() - r.fetchedAt >= intervalMs) refresh(p.id, { force: true });
      }
    };
    const onVisible = () => {
      if (doc?.visibilityState === "visible") refreshAll();
    };
    const timer = setInterval(tick, 30_000);
    doc?.addEventListener?.("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      doc?.removeEventListener?.("visibilitychange", onVisible);
    };
  }

  /* ----------------------------------------------------------- config */

  function updateConfig(patch) {
    const before = state.config;
    commit((s) => ({ config: deepMerge(s.config, patch) }));
    // Provider settings changed: drop cached tokens and refetch.
    for (const p of providers) {
      if (JSON.stringify(before.providers?.[p.id]) !== JSON.stringify(state.config.providers?.[p.id])) {
        for (const k of [...memo.keys()]) if (k.startsWith(`${p.id}:`)) memo.delete(k);
        if (p.isEnabled(providerConfig(p.id))) refresh(p.id, { force: true });
      }
    }
  }

  /* ------------------------------------------------------------ todos */

  function addTodo({ title, status = "todo", link = null, notes = "" }) {
    const text = String(title ?? "").trim();
    if (!text) return null;
    const todo = { id: newId(), title: text.slice(0, 500), notes, status, link, createdAt: now(), updatedAt: now(), order: now() };
    commit((s) => ({ todos: [...s.todos, todo] }));
    return todo;
  }

  function updateTodo(id, patch) {
    commit((s) => ({
      todos: s.todos.map((t) => {
        if (t.id !== id) return t;
        const next = { ...t, ...patch, updatedAt: now() };
        if (patch.status === "done" && t.status !== "done") next.completedAt = now();
        if (patch.status && patch.status !== "done") delete next.completedAt;
        return next;
      }),
    }));
  }

  function removeTodo(id) {
    commit((s) => ({ todos: s.todos.filter((t) => t.id !== id) }));
  }

  /** Move to `status`, placed before `beforeId` (or at the end). */
  function moveTodo(id, status, beforeId = null) {
    commit((s) => {
      const lane = s.todos.filter((t) => t.status === status && t.id !== id).sort((a, b) => a.order - b.order);
      const idx = beforeId ? lane.findIndex((t) => t.id === beforeId) : -1;
      const prev = idx > 0 ? lane[idx - 1].order : idx === 0 ? lane[0].order - 1000 : lane.at(-1)?.order ?? now();
      const next = idx >= 0 ? lane[idx].order : prev + 2000;
      const order = (prev + next) / 2;
      return {
        todos: s.todos.map((t) => {
          if (t.id !== id) return t;
          const moved = { ...t, status, order, updatedAt: now() };
          if (status === "done" && t.status !== "done") moved.completedAt = now();
          if (status !== "done") delete moved.completedAt;
          return moved;
        }),
      };
    });
  }

  function clearDone() {
    commit((s) => ({ todos: s.todos.filter((t) => t.status !== "done") }));
  }

  function todoFromItem(item) {
    const existing = state.todos.find((t) => t.link?.key === item.key && t.status !== "done");
    if (existing) return existing;
    return addTodo({
      title: item.title,
      link: { key: item.key, url: item.url, ref: item.ref, provider: item.provider, kind: item.kind },
    });
  }

  /* ---------------------------------------------------- conversations */

  async function workspaceFor(repo) {
    const ws = state.config.workspaces ?? {};
    const mapped = repo ? ws.repoPaths?.[repo] : null;
    if (mapped) return { dir: mapped, worktree: ws.useWorktree !== false };
    if (repo) {
      if (!memo.has("workspaces")) memo.set("workspaces", await agent.listWorkspaces().catch(() => []));
      const name = repo.split("/")[1]?.toLowerCase();
      const match = memo.get("workspaces").find((w) => String(w.path).split("/").filter(Boolean).at(-1)?.toLowerCase() === name);
      if (match) return { dir: match.path, worktree: ws.useWorktree !== false };
    }
    return { dir: ws.defaultDir || "", worktree: false };
  }

  async function launch(item, action) {
    const provider = providers.find((p) => p.id === item.provider);
    const repo = provider?.repoFor?.(item, providerConfig(item.provider)) ?? null;
    const { dir, worktree } = await workspaceFor(repo);
    const id = await agent.startConversation({
      text: action.prompt,
      workingDir: dir,
      worktree,
      title: action.title,
      tags: { statusaction: action.id, statusref: String(item.ref ?? item.key).slice(0, 200) },
    });
    commit((s) => {
      const list = [{ id, action: action.id, label: action.label, at: now() }, ...(s.launches[item.key] ?? [])].slice(0, 5);
      const launches = { ...s.launches, [item.key]: list };
      // Bound the map: keep the 200 most recently used items.
      const keys = Object.keys(launches).sort((a, b) => (launches[b][0]?.at ?? 0) - (launches[a][0]?.at ?? 0));
      return { launches: Object.fromEntries(keys.slice(0, 200).map((k) => [k, launches[k]])) };
    });
    markSeen(item);
    return id;
  }

  function toast(message, kind = "info", link = null) {
    set({ toast: { id: newId(), message, kind, link } });
  }

  return {
    get state() {
      return state;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    agent,
    providers,
    memo,
    load,
    refresh,
    refreshAll,
    startAutoRefresh,
    enabledProviders,
    providerConfig,
    updateConfig,
    isNew,
    isIgnored,
    setIgnored,
    visibleSections,
    markSeen,
    addTodo,
    updateTodo,
    removeTodo,
    moveTodo,
    clearDone,
    todoFromItem,
    workspaceFor,
    launch,
    toast,
    dismissToast: () => set({ toast: null }),
    flush() {
      writeServer.flush();
      writeSnapshot.flush();
    },
    dispose() {
      writeServer.flush();
      writeSnapshot.cancel();
      disposed = true;
      for (const c of controllers) c.abort();
      listeners.clear();
    },
  };
}
