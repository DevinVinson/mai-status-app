import { ItemRow, SkeletonList } from "./Items.jsx";
import { ProviderStatus } from "./ProviderView.jsx";
import { QuickAdd, TodoRow } from "./Todos.jsx";
import { allItems } from "./hooks.js";
import { Icon } from "./icons.jsx";

export function Overview({ store, state, navigate, appNavigate, now }) {
  const enabled = store.enabledProviders();
  const items = allItems(state, enabled.map((p) => p.id)).filter((i) => !store.isIgnored(i));
  const attention = items.filter((i) => i.attention).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const fresh = items.filter((i) => !i.attention && store.isNew(i)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const todoCfg = state.config.todos ?? {};
  const showTodos = todoCfg.showOnOverview !== false;
  const doing = state.todos.filter((t) => t.status === "doing").sort((a, b) => a.order - b.order);
  const todo = todoCfg.overviewInclude === "doing" ? [] : state.todos.filter((t) => t.status === "todo").sort((a, b) => a.order - b.order);
  const limit = Math.max(1, Math.min(30, Number(todoCfg.overviewLimit) || 8));
  const openCount = state.todos.filter((t) => t.status !== "done").length;

  const hideTodos = () => {
    store.updateConfig({ todos: { showOnOverview: false } });
    store.toast("Todos hidden from Overview", "info", { label: "Undo", run: () => store.updateConfig({ todos: { showOnOverview: true } }) });
  };
  const anyLoading = enabled.some((p) => !state.results[p.id]?.sections?.length && ["idle", "loading"].includes(state.results[p.id]?.status));

  return (
    <div class={`st-overview${showTodos ? "" : " st-overview--full"}`}>
      <div class="st-overview__main st-stack">
        {!showTodos ? (
          <div class="st-overview__bar">
            <button type="button" class="st-btn st-btn--sm st-btn--ghost" onClick={() => store.updateConfig({ todos: { showOnOverview: true } })}>
              <Icon.board /> Show todos{openCount ? ` (${openCount})` : ""}
            </button>
          </div>
        ) : null}
        {enabled.map((p) => (
          <ProviderStatus key={p.id} provider={p} result={state.results[p.id]} store={store} navigate={navigate} now={now} />
        ))}

        <div class="st-tiles">
          {enabled.flatMap((p) =>
            store.visibleSections(p.id).map((s) => {
              const newCount = s.items.filter((i) => store.isNew(i)).length;
              return (
                <button type="button" class="st-tile" key={`${p.id}:${s.id}`} onClick={() => appNavigate(p.id)}>
                  <span class="st-tile__label">{p.label} · {s.title}</span>
                  <span class="st-tile__value">{s.items.length}</span>
                  {newCount ? <span class="st-tile__new">{newCount} new</span> : <span class="st-tile__new st-muted">up to date</span>}
                </button>
              );
            }),
          )}
        </div>

        <section class="st-section" aria-labelledby="st-attn-h">
          <header class="st-section__head">
            <h3 id="st-attn-h" class="st-section__title">Needs your attention</h3>
            <span class="st-count">{attention.length}</span>
          </header>
          {anyLoading && !attention.length ? <SkeletonList rows={3} /> : attention.length ? (
            <ul class="st-items">
              {attention.map((i) => <ItemRow key={i.key} item={i} store={store} navigate={navigate} now={now} />)}
            </ul>
          ) : (
            <p class="st-empty-line">Nothing is waiting on you. Failing CI, review requests, requested changes and replies show up here.</p>
          )}
        </section>

        <section class="st-section" aria-labelledby="st-new-h">
          <header class="st-section__head">
            <h3 id="st-new-h" class="st-section__title">New activity</h3>
            <span class="st-count">{fresh.length}</span>
            {fresh.length ? <button type="button" class="st-link" onClick={() => store.markSeen(fresh)}>Mark all seen</button> : null}
          </header>
          {fresh.length ? (
            <ul class="st-items">
              {fresh.slice(0, 15).map((i) => <ItemRow key={i.key} item={i} store={store} navigate={navigate} now={now} />)}
            </ul>
          ) : (
            <p class="st-empty-line">You're caught up.</p>
          )}
        </section>
      </div>

      {showTodos ? (
        <aside class="st-overview__side st-stack" aria-label="Todos">
          <section class="st-card">
            <header class="st-section__head">
              <h3 class="st-section__title">{todoCfg.overviewTitle?.trim() || "Today"}</h3>
              <button type="button" class="st-link" onClick={() => appNavigate("todos")}>All todos</button>
              <button type="button" class="st-btn st-btn--icon st-btn--ghost" aria-label="Hide todos from Overview" title="Hide (change in Settings → Todos)" onClick={hideTodos}>
                <Icon.x />
              </button>
            </header>
            <QuickAdd store={store} placeholder="Add a todo…" />
            {doing.length || todo.length ? (
              <ul class="st-todos">
                {[...doing, ...todo].slice(0, limit).map((t) => <TodoRow key={t.id} todo={t} store={store} compact />)}
              </ul>
            ) : (
              <p class="st-empty-line">{todoCfg.overviewInclude === "doing" ? "Nothing in progress." : "No open todos."}</p>
            )}
            {doing.length + todo.length > limit ? (
              <button type="button" class="st-link" onClick={() => appNavigate("todos")}>+{doing.length + todo.length - limit} more</button>
            ) : null}
          </section>
        </aside>
      ) : null}
    </div>
  );
}
