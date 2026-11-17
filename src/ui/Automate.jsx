import { useEffect, useState } from "preact/hooks";
import { FREQUENCIES, createOrchestrator } from "../lib/orchestrator.js";
import { errorMessage, relativeTime, useMounted } from "./hooks.js";

function frequencyLabel(m) {
  return m < 60 ? `Every ${m} minutes` : m === 60 ? "Every hour" : `Every ${m / 60} hours`;
}

export function Automate({ store, state, navigate, now }) {
  const mounted = useMounted();
  const orch = store.memo.get("orchestrator") ?? createOrchestrator(store.agent);
  store.memo.set("orchestrator", orch);
  const cfg = state.config.orchestrator;
  const [available, setAvailable] = useState(null);
  const [automation, setAutomation] = useState(null);
  const [runs, setRuns] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notify, setNotify] = useState(cfg.notify ?? "");

  async function reload() {
    const ok = await orch.available();
    if (!mounted.current) return;
    setAvailable(ok);
    if (!ok || !cfg.automationId) return;
    const a = await orch.get(cfg.automationId);
    if (!mounted.current) return;
    if (!a) {
      store.updateConfig({ orchestrator: { automationId: null } });
      setAutomation(null);
      return;
    }
    setAutomation(a);
    orch.runs(cfg.automationId).then((r) => mounted.current && setRuns(r)).catch(() => {});
  }

  useEffect(() => {
    reload();
  }, [cfg.automationId]);

  async function act(fn, success) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (success) store.toast(success, "success");
      await reload();
    } catch (e) {
      if (mounted.current) setError(errorMessage(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const create = () =>
    act(async () => {
      store.updateConfig({ orchestrator: { notify } });
      const created = await orch.create({ config: state.config, everyMinutes: cfg.everyMinutes, notify });
      store.updateConfig({ orchestrator: { automationId: created.id } });
    }, "Orchestrator created");

  const enabled = automation?.enabled !== false;

  return (
    <div class="st-stack st-automate">
      <section class="st-card">
        <header class="st-card__head">
          <h2>Orchestrator <span class="st-badge st-badge--preview">Preview</span></h2>
        </header>
        <p class="st-muted">
          A scheduled OpenHands automation that checks your GitHub{state.config.providers.linear.enabled ? " and Linear" : ""} work on its own, compares it with what it reported last time, and messages you only when something new needs you: failing CI, requested changes, new review requests, or replies. It reads this App's settings from the Agent Server and never pushes code or posts on GitHub.
        </p>

        {available === false ? (
          <div class="st-callout st-callout--setup" role="status">
            <strong>The Automation service isn't reachable from this Agent Server.</strong>
            <p>Start OpenHands with automations enabled, then come back here.</p>
          </div>
        ) : null}

        <div class="st-formrow">
          <label class="st-formrow__label" for="orch-freq">Check</label>
          <div class="st-formrow__control">
            <select id="orch-freq" class="st-field" value={cfg.everyMinutes} onChange={(e) => store.updateConfig({ orchestrator: { everyMinutes: Number(e.currentTarget.value) } })}>
              {FREQUENCIES.map((m) => <option key={m} value={m}>{frequencyLabel(m)}</option>)}
            </select>
          </div>
        </div>
        <div class="st-formrow">
          <label class="st-formrow__label" for="orch-notify">Notify me via</label>
          <div class="st-formrow__control">
            <input id="orch-notify" class="st-field" value={notify} maxLength={300} placeholder="e.g. a Slack DM using the Slack MCP server"
              onInput={(e) => setNotify(e.currentTarget.value)} onBlur={() => store.updateConfig({ orchestrator: { notify } })} />
            <p class="st-hint">Describe a connected MCP server or a saved secret (for example a webhook URL secret). Leave empty to only record findings.</p>
          </div>
        </div>

        {error ? <div class="st-callout st-callout--error" role="alert">{error}</div> : null}

        <div class="st-row">
          {!cfg.automationId ? (
            <button type="button" class="st-btn st-btn--primary" disabled={busy || available === false} onClick={create}>
              {busy ? "Creating…" : "Create orchestrator"}
            </button>
          ) : (
            <>
              <button type="button" class="st-btn st-btn--primary" disabled={busy}
                onClick={() => act(() => orch.update(cfg.automationId, { config: state.config, everyMinutes: cfg.everyMinutes, notify }), "Orchestrator updated")}>
                Save changes
              </button>
              <button type="button" class="st-btn" disabled={busy} onClick={() => act(() => orch.runNow(cfg.automationId), "Run started")}>Run now</button>
              <button type="button" class="st-btn" disabled={busy}
                onClick={() => act(() => orch.update(cfg.automationId, { enabled: !enabled }), enabled ? "Orchestrator paused" : "Orchestrator resumed")}>
                {enabled ? "Pause" : "Resume"}
              </button>
              <button type="button" class="st-btn" onClick={() => navigate(`/automations/${cfg.automationId}`)}>Open in Automations</button>
              <button type="button" class="st-btn st-btn--danger" disabled={busy}
                onClick={() => act(async () => {
                  await orch.remove(cfg.automationId);
                  store.updateConfig({ orchestrator: { automationId: null } });
                }, "Orchestrator deleted")}>
                Delete
              </button>
            </>
          )}
        </div>
      </section>

      {automation ? (
        <section class="st-card">
          <header class="st-card__head">
            <h2>Recent runs</h2>
            <span class={`st-badge ${enabled ? "st-badge--ci-success" : ""}`}>{enabled ? "Active" : "Paused"}</span>
          </header>
          {runs.length ? (
            <ul class="st-runs">
              {runs.map((r) => (
                <li key={r.id}>
                  <span class={`st-badge st-badge--run-${String(r.status ?? "").toLowerCase()}`}>{r.status ?? "unknown"}</span>
                  <span class="st-muted">{relativeTime(r.started_at ?? r.created_at, now)}</span>
                  {r.conversation_id ? <button type="button" class="st-link" onClick={() => navigate(`/conversations/${r.conversation_id}`)}>Conversation</button> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p class="st-empty-line">No runs yet.</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
