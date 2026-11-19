import { useState } from "preact/hooks";
import { Section, SkeletonList } from "./Items.jsx";
import { relativeTime } from "./hooks.js";

export function ProviderStatus({ provider, result, store, navigate, now }) {
  if (!result) return null;
  if (result.status === "error") {
    return (
      <div class={`st-callout ${result.setup ? "st-callout--setup" : "st-callout--error"}`} role="alert">
        <div>
          <strong>{provider.label}: {result.error}</strong>
          {result.hint ? <p>{result.hint}</p> : null}
          {result.sections?.length ? <p class="st-muted">Showing data from {relativeTime(result.fetchedAt, now)}.</p> : null}
        </div>
        <div class="st-callout__actions">
          {result.setup ? (
            <button type="button" class="st-btn st-btn--sm" onClick={() => navigate("/settings/secrets")}>Open Secrets</button>
          ) : null}
          <button type="button" class="st-btn st-btn--sm" onClick={() => store.refresh(provider.id, { force: true })}>Retry</button>
        </div>
      </div>
    );
  }
  return null;
}

export function ProviderView({ provider, store, state, navigate, appNavigate, now }) {
  const [filter, setFilter] = useState("");
  const [onlyNew, setOnlyNew] = useState(false);
  const result = state.results[provider.id];
  const cfg = store.providerConfig(provider.id);

  if (!provider.isEnabled(cfg)) {
    return (
      <div class="st-empty">
        <h2>{provider.label} is off</h2>
        <p>Turn it on in Settings to watch your {provider.label} work here.</p>
        <button type="button" class="st-btn st-btn--primary" onClick={() => appNavigate("settings")}>Open settings</button>
      </div>
    );
  }

  const sections = store.visibleSections(provider.id);
  const ignored = [...new Map((result?.sections ?? []).flatMap((s) => s.items)
    .filter((item) => store.isIgnored(item)).map((item) => [item.key, item])).values()];
  const firstLoad = !sections.length && (result?.status === "loading" || result?.status === "idle");
  return (
    <div class="st-stack">
      <div class="st-toolbar">
        <input
          class="st-field st-field--search"
          type="search"
          placeholder={`Filter ${provider.label}…`}
          aria-label={`Filter ${provider.label} items`}
          value={filter}
          onInput={(e) => setFilter(e.currentTarget.value)}
        />
        <label class="st-toggle">
          <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.currentTarget.checked)} /> Only new
        </label>
        {result?.meta?.tokenSource || result?.meta?.transport ? (
          <span class="st-muted st-small">
            via {result.meta.tokenSource ?? result.meta.transport}
            {result.meta.durationMs ? ` · loaded in ${(result.meta.durationMs / 1000).toFixed(1)}s` : ""}
          </span>
        ) : null}
        {result?.meta?.rateLimit ? (
          <span class="st-muted st-small" title={`Resets ${result.meta.rateLimit.resetAt}`}>
            {result.meta.rateLimit.remaining}/{result.meta.rateLimit.limit} API points left
          </span>
        ) : null}
      </div>
      <ProviderStatus provider={provider} result={result} store={store} navigate={navigate} now={now} />
      {firstLoad ? <SkeletonList rows={6} /> : null}
      {sections.map((section) => (
        <Section key={section.id} section={section} store={store} navigate={navigate} now={now} filter={filter} onlyNew={onlyNew} />
      ))}
      {ignored.length ? (
        <Section key="ignored" section={{ id: "ignored", title: "Ignored", items: ignored }}
          store={store} navigate={navigate} now={now} filter={filter} collapsedByDefault />
      ) : null}
    </div>
  );
}
