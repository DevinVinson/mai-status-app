import { useEffect } from "preact/hooks";
import { Icon } from "./icons.jsx";
import { relativeTime, useNow, useStore } from "./hooks.js";
import { Overview } from "./Overview.jsx";
import { ProviderView } from "./ProviderView.jsx";
import { Todos } from "./Todos.jsx";
import { Settings } from "./Settings.jsx";
import { Automate } from "./Automate.jsx";

export function routeFor(path, providers) {
  const first = String(path ?? "").split("/").filter(Boolean)[0] ?? "";
  if (first === "") return { tab: "overview" };
  if (["todos", "settings", "automate"].includes(first)) return { tab: first };
  if (providers.some((p) => p.id === first)) return { tab: first };
  return { tab: "not-found", segment: first };
}

function Toast({ store, toast, navigate }) {
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => store.dismissToast(), toast.kind === "error" ? 10_000 : 6_000);
    return () => clearTimeout(t);
  }, [toast?.id]);
  if (!toast) return null;
  return (
    <div class={`st-toast st-toast--${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"}>
      <span>{toast.message}</span>
      {toast.link ? (
        <button type="button" class="st-link" onClick={() => {
          store.dismissToast();
          if (toast.link.run) toast.link.run();
          else navigate(toast.link.path);
        }}>{toast.link.label}</button>
      ) : null}
      <button type="button" class="st-btn st-btn--icon st-btn--ghost" aria-label="Dismiss" onClick={() => store.dismissToast()}><Icon.x /></button>
    </div>
  );
}

export function App({ store, path, navigate, basePath }) {
  const state = useStore(store);
  const now = useNow();
  const route = routeFor(path, store.providers);
  const enabled = store.enabledProviders();
  const appNavigate = (sub) => navigate(sub ? `${basePath}/${sub}` : basePath);

  const tabs = [
    { id: "overview", label: "Overview" },
    ...enabled.map((p) => {
      const n = (state.results[p.id]?.sections ?? []).reduce((acc, s) => acc + s.items.filter((i) => store.isNew(i)).length, 0);
      return { id: p.id, label: p.label, badge: n || null };
    }),
    { id: "todos", label: "Todos", badge: state.todos.filter((t) => t.status === "doing").length || null },
    { id: "automate", label: "Automate" },
    { id: "settings", label: "Settings" },
  ];

  const loading = enabled.some((p) => state.results[p.id]?.status === "loading");
  const fetchedTimes = enabled.map((p) => state.results[p.id]?.fetchedAt).filter(Boolean);
  const oldest = fetchedTimes.length ? Math.min(...fetchedTimes) : null;
  const provider = store.providers.find((p) => p.id === route.tab);
  const today = new Date(now).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  let body;
  if (route.tab === "overview") body = <Overview store={store} state={state} navigate={navigate} appNavigate={appNavigate} now={now} />;
  else if (route.tab === "todos") body = <Todos store={store} state={state} />;
  else if (route.tab === "settings") body = <Settings store={store} state={state} navigate={navigate} />;
  else if (route.tab === "automate") body = <Automate store={store} state={state} navigate={navigate} now={now} />;
  else if (provider) body = <ProviderView provider={provider} store={store} state={state} navigate={navigate} appNavigate={appNavigate} now={now} />;
  else {
    body = (
      <div class="st-empty">
        <h2>Page not found</h2>
        <p>Status has no “{route.segment}” page.</p>
        <button type="button" class="st-btn st-btn--primary" onClick={() => appNavigate("")}>Back to overview</button>
      </div>
    );
  }

  return (
    <>
    <div class="st-shell">
      <header class="st-header">
        <div class="st-header__title">
          <h1>Status</h1>
          <p class="st-muted">{today}</p>
        </div>
        <div class="st-header__actions">
          <span class="st-muted st-small" aria-live="polite">
            {loading ? "Refreshing…" : oldest ? `Updated ${relativeTime(oldest, now)}` : ""}
          </span>
          <button type="button" class="st-btn" disabled={loading} onClick={() => store.refreshAll({ force: true })}>
            <Icon.refresh class={loading ? "st-spin" : ""} /> Refresh
          </button>
        </div>
      </header>
      <nav class="st-tabs" aria-label="Status sections">
        {tabs.map((t) => (
          <button
            type="button"
            key={t.id}
            class="st-tab"
            aria-current={route.tab === t.id ? "page" : undefined}
            onClick={() => appNavigate(t.id === "overview" ? "" : t.id)}
          >
            {t.label}
            {t.badge ? <span class="st-tab__badge">{t.badge}</span> : null}
          </button>
        ))}
      </nav>
      <div class="st-body">{body}</div>
    </div>
    {/* Outside the shell: its container query creates layout containment,
        which would make the fixed-position toast relative to the shell. */}
    <Toast store={store} toast={state.toast} navigate={navigate} />
    </>
  );
}
