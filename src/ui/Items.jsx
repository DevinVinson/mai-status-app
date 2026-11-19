import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./icons.jsx";
import { errorMessage, relativeTime } from "./hooks.js";

function KindIcon({ item }) {
  if (item.kind === "pr") {
    const I = item.state === "draft" ? Icon.draft : Icon.pr;
    return <I class={`st-kind st-kind--${item.state === "draft" ? "draft" : "open"}`} />;
  }
  if (item.kind === "task") return <Icon.task class="st-kind st-kind--task" style={item.stateColor ? { color: item.stateColor } : undefined} />;
  return <Icon.issue class="st-kind st-kind--open" />;
}

const CI_LABEL = { success: "CI passing", failure: "CI failing", pending: "CI running" };
const REVIEW_LABEL = { approved: "Approved", changes_requested: "Changes requested", review_required: "Review required" };
const REASON_LABEL = {
  created: "Author",
  commented: "Commented",
  watched: "Watched",
  "review-requested": "Review requested",
  reviewed: "Reviewed",
  assigned: "Assigned",
  subscribed: "Subscribed",
};

export function Badges({ item }) {
  return (
    <span class="st-badges">
      {item.ci ? <span class={`st-badge st-badge--ci-${item.ci}`}>{CI_LABEL[item.ci]}</span> : null}
      {item.review && item.review !== "review_required" ? (
        <span class={`st-badge st-badge--review-${item.review}`}>{REVIEW_LABEL[item.review]}</span>
      ) : null}
      {item.unresolvedThreads > 0 ? <span class="st-badge">{item.unresolvedThreads} unresolved</span> : null}
      {item.mergeable === "CONFLICTING" ? <span class="st-badge st-badge--warn">Conflicts</span> : null}
      {item.priority && item.provider === "linear" && item.priorityValue && item.priorityValue <= 2 ? (
        <span class={`st-badge ${item.priorityValue === 1 ? "st-badge--danger" : "st-badge--warn"}`}>{item.priority}</span>
      ) : null}
      {item.provider === "linear" && item.state ? <span class="st-badge">{item.state}</span> : null}
      {(item.labels ?? []).slice(0, 3).map((l) => (
        <span class="st-label" key={l.name}>
          {l.color ? <span class="st-label__dot" style={{ background: l.color }} /> : null}
          {l.name}
        </span>
      ))}
    </span>
  );
}

function Menu({ label, children, align = "end" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        ref.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div class="st-menu" ref={ref}>
      <button type="button" class="st-btn st-btn--icon" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((v) => !v)}>
        <Icon.more />
      </button>
      {open ? (
        <div class={`st-menu__panel st-menu__panel--${align}`} role="menu" onClick={(e) => e.target.closest("[role=menuitem]") && setOpen(false)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

export function ItemRow({ item, store, navigate, now, compact = false }) {
  const [busy, setBusy] = useState(null);
  const cfg = store.providerConfig(item.provider);
  const provider = store.providers.find((p) => p.id === item.provider);
  const actions = provider?.actions(item, cfg) ?? [];
  const primary = actions.find((a) => a.primary);
  const fresh = store.isNew(item);
  const launches = store.state.launches[item.key] ?? [];
  const linkedTodo = store.state.todos.find((t) => t.link?.key === item.key && t.status !== "done");

  async function run(action) {
    setBusy(action.id);
    try {
      const id = await store.launch(item, action);
      store.toast(`${action.label}: conversation started for ${item.ref}`, "success", { label: "Open", path: `/conversations/${id}` });
    } catch (error) {
      store.toast(`Couldn't start the conversation: ${errorMessage(error)}`, "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <li class={`st-item${fresh ? " st-item--new" : ""}${item.attention ? " st-item--attention" : ""}`}>
      <KindIcon item={item} />
      <div class="st-item__body">
        <div class="st-item__title-row">
          {fresh ? <span class="st-new" title="New activity since you last looked"><Icon.dot /><span class="st-sr">New activity</span></span> : null}
          <a class="st-item__title" href={item.url} target="_blank" rel="noopener noreferrer" onClick={() => store.markSeen(item)}>
            {item.title}
          </a>
          {item.attentionReason ? <span class="st-attn">{item.attentionReason}</span> : null}
          {fresh && item.activity && !item.attentionReason ? <span class="st-attn st-attn--activity">{item.activity}</span> : null}
        </div>
        <div class="st-item__meta">
          <span class="st-ref">{item.ref}</span>
          {item.author ? <span>{item.author}</span> : null}
          <span title={item.updatedAt}>updated {relativeTime(item.updatedAt, now)}</span>
          {item.comments ? (
            <span class="st-comments" title={`${item.comments} comments`}><Icon.comment /> {item.comments}</span>
          ) : null}
          {!compact ? (item.reasons ?? []).map((r) => <span class="st-reason" key={r}>{REASON_LABEL[r] ?? r}</span>) : null}
          <Badges item={item} />
        </div>
        {fresh && item.lastComment ? (
          <p class="st-item__comment">
            <strong>{item.lastComment.author}</strong> {relativeTime(item.lastComment.at, now)}: {item.lastComment.text}
          </p>
        ) : null}
        {launches.length || linkedTodo ? (
          <div class="st-item__links">
            {launches.slice(0, 2).map((l) => (
              <button type="button" class="st-chip" key={l.id} onClick={() => navigate(`/conversations/${l.id}`)}>
                <Icon.chat /> {l.label} · {relativeTime(l.at, now)}
              </button>
            ))}
            {linkedTodo ? <span class="st-chip st-chip--static"><Icon.task /> In todos · {linkedTodo.status}</span> : null}
          </div>
        ) : null}
      </div>
      <div class="st-item__actions">
        {primary ? (
          <button type="button" class="st-btn st-btn--primary st-btn--sm" disabled={Boolean(busy)} onClick={() => run(primary)}>
            {busy === primary.id ? "Starting…" : primary.label}
          </button>
        ) : null}
        <Menu label={`Actions for ${item.ref}`}>
          {actions.filter((a) => a !== primary).map((a) => (
            <button type="button" role="menuitem" key={a.id} class="st-menu__item" disabled={Boolean(busy)} onClick={() => run(a)}>
              <Icon.chat /> {busy === a.id ? "Starting…" : a.label}
            </button>
          ))}
          <div class="st-menu__sep" role="separator" />
          <button type="button" role="menuitem" class="st-menu__item" onClick={() => {
            store.todoFromItem(item);
            store.toast(`Added ${item.ref} to todos`, "success");
          }}>
            <Icon.plus /> Add to todos
          </button>
          {item.provider === "github" && item.kind === "pr" ? (
            <button type="button" role="menuitem" class="st-menu__item" onClick={() => {
              const ignored = !store.isIgnored(item);
              store.setIgnored(item, ignored);
              store.toast(`${item.ref} ${ignored ? "ignored" : "restored"}`, "info",
                { label: "Undo", run: () => store.setIgnored(item, !ignored) });
            }}>
              {store.isIgnored(item) ? "Stop ignoring PR" : "Ignore PR"}
            </button>
          ) : null}
          {fresh ? (
            <button type="button" role="menuitem" class="st-menu__item" onClick={() => store.markSeen(item)}>
              <Icon.check /> Mark as seen
            </button>
          ) : null}
          <a role="menuitem" class="st-menu__item" href={item.url} target="_blank" rel="noopener noreferrer" onClick={() => store.markSeen(item)}>
            <Icon.external /> Open in {store.providers.find((p) => p.id === item.provider)?.label ?? "browser"}
          </a>
        </Menu>
      </div>
    </li>
  );
}

export function Section({ section, store, navigate, now, filter = "", onlyNew = false, collapsedByDefault = false }) {
  const [collapsed, setCollapsed] = useState(collapsedByDefault);
  const q = filter.trim().toLowerCase();
  const items = section.items.filter((i) => {
    if (onlyNew && !store.isNew(i)) return false;
    if (!q) return true;
    return `${i.title} ${i.ref} ${i.author ?? ""} ${(i.labels ?? []).map((l) => l.name).join(" ")}`.toLowerCase().includes(q);
  });
  const newCount = section.items.filter((i) => store.isNew(i)).length;
  const headingId = `st-sec-${section.id}`;
  return (
    <section class="st-section" aria-labelledby={headingId}>
      <header class="st-section__head">
        <button type="button" class="st-section__toggle" aria-expanded={!collapsed} onClick={() => setCollapsed((v) => !v)}>
          <Icon.chevron class={`st-chevron${collapsed ? "" : " st-chevron--open"}`} />
          <h3 id={headingId}>{section.title}</h3>
          <span class="st-count">{section.items.length}</span>
          {newCount ? <span class="st-count st-count--new">{newCount} new</span> : null}
        </button>
        {newCount ? (
          <button type="button" class="st-link" onClick={() => store.markSeen(section.items)}>Mark all seen</button>
        ) : null}
      </header>
      {collapsed ? null : items.length ? (
        <ul class="st-items">
          {items.map((item) => <ItemRow key={item.key} item={item} store={store} navigate={navigate} now={now} />)}
        </ul>
      ) : (
        <p class="st-empty-line">{q || onlyNew ? "Nothing matches the current filter." : section.description ? `Nothing here. ${section.description}` : "Nothing here."}</p>
      )}
    </section>
  );
}

export function SkeletonList({ rows = 4 }) {
  return (
    <ul class="st-items" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li class="st-item st-item--skeleton" key={i}>
          <span class="st-skel st-skel--icon" />
          <div class="st-item__body"><span class="st-skel st-skel--title" /><span class="st-skel st-skel--meta" /></div>
        </li>
      ))}
    </ul>
  );
}
