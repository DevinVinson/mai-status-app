import { useEffect, useState } from "preact/hooks";
import { normalizeRepos, validRepo, GITHUB_SECRET_CANDIDATES, SECTION_DEFS } from "../providers/github.js";
import { LINEAR_SECRET_CANDIDATES, mcpServersFromSettings } from "../providers/linear.js";
import { APP_DIR } from "../lib/agent.js";
import { useMounted } from "./hooks.js";

function Field({ label, hint, children, id }) {
  return (
    <div class="st-formrow">
      <label class="st-formrow__label" for={id}>{label}</label>
      <div class="st-formrow__control">
        {children}
        {hint ? <p class="st-hint">{hint}</p> : null}
      </div>
    </div>
  );
}

function SecretSelect({ id, value, names, candidates, onChange, fallback }) {
  const options = [...new Set([value, ...names].filter(Boolean))];
  const used = names.includes(value) ? value : candidates.find((c) => names.includes(c));
  let hint = "No matching secret yet. Add one in Settings → Secrets.";
  if (used === value) hint = "Secret found.";
  else if (used) hint = `${value} is not set; using ${used} instead.`;
  else if (fallback) hint = `No matching secret; ${fallback}`;
  return (
    <>
      <select id={id} class="st-field" value={value} onChange={(e) => onChange(e.currentTarget.value)}>
        {options.map((n) => <option key={n} value={n}>{n}{names.includes(n) ? "" : " (not set)"}</option>)}
      </select>
      <p class={`st-hint ${used ? "st-ok" : ""}`}>{hint}</p>
    </>
  );
}

export function Settings({ store, state, navigate }) {
  const mounted = useMounted();
  const cfg = state.config;
  const gh = cfg.providers.github;
  const ln = cfg.providers.linear;
  const [secretNames, setSecretNames] = useState([]);
  const [mcpNames, setMcpNames] = useState([]);
  const [workspaces, setWorkspaces] = useState([]);
  const [repoText, setRepoText] = useState(gh.watchedRepos.join("\n"));
  const [mapText, setMapText] = useState(
    Object.entries(cfg.workspaces.repoPaths ?? {}).map(([r, p]) => `${r} = ${p}`).join("\n"),
  );

  useEffect(() => {
    store.agent.listSecretNames().then((n) => mounted.current && setSecretNames(n)).catch(() => {});
    store.agent.request("/api/settings").then((s) => mounted.current && setMcpNames(Object.keys(mcpServersFromSettings(s)))).catch(() => {});
    store.agent.listWorkspaces().then((w) => mounted.current && setWorkspaces(w)).catch(() => {});
  }, [store]);

  const badRepos = repoText.split(/[\n,]/).map((r) => r.trim()).filter((r) => r && !validRepo(r));
  const setGh = (patch) => store.updateConfig({ providers: { github: patch } });
  const setLn = (patch) => store.updateConfig({ providers: { linear: patch } });
  const todos = cfg.todos ?? {};
  const setTodos = (patch) => store.updateConfig({ todos: patch });
  const doneCount = state.todos.filter((t) => t.status === "done").length;

  const saveMappings = () => {
    const repoPaths = {};
    for (const line of mapText.split("\n")) {
      const [repo, ...rest] = line.split("=");
      const path = rest.join("=").trim();
      if (validRepo(repo?.trim()) && path.startsWith("/")) repoPaths[repo.trim()] = path;
    }
    // Replace, not merge, so removed lines disappear.
    store.updateConfig({ workspaces: { repoPaths: null } });
    store.updateConfig({ workspaces: { repoPaths } });
    store.toast("Workspace mappings saved", "success");
  };

  return (
    <div class="st-settings st-stack">
      <section class="st-card">
        <header class="st-card__head">
          <h2>GitHub</h2>
          <label class="st-switch"><input type="checkbox" checked={gh.enabled !== false} onChange={(e) => setGh({ enabled: e.currentTarget.checked })} /> Enabled</label>
        </header>
        <Field id="gh-source" label="Token" hint="The token is read from the Agent Server when Status refreshes and is never stored in the browser. The gh CLI option runs `gh auth token` on the Agent Server machine.">
          <select id="gh-source" class="st-field" value={gh.tokenSource} onChange={(e) => setGh({ tokenSource: e.currentTarget.value })}>
            <option value="auto">Automatic (secret, then gh CLI)</option>
            <option value="secret">OpenHands secret only</option>
            <option value="gh">gh CLI only</option>
          </select>
        </Field>
        {gh.tokenSource !== "gh" ? (
          <Field id="gh-secret" label="Secret name">
            <SecretSelect id="gh-secret" value={gh.secretName} names={secretNames} candidates={GITHUB_SECRET_CANDIDATES} onChange={(v) => setGh({ secretName: v })}
              fallback={gh.tokenSource === "auto" ? "falling back to the gh CLI." : null} />
          </Field>
        ) : null}
        <Field id="gh-repos" label="Watched repositories" hint="One owner/repo per line. Your open issues in these repositories get their own section.">
          <textarea
            id="gh-repos"
            class="st-field st-field--area"
            rows={4}
            placeholder={"OpenHands/OpenHands\nOpenHands/software-agent-sdk"}
            value={repoText}
            aria-invalid={badRepos.length > 0}
            onInput={(e) => setRepoText(e.currentTarget.value)}
            onBlur={() => !badRepos.length && setGh({ watchedRepos: normalizeRepos(repoText.split(/[\n,]/)) })}
          />
          {badRepos.length ? <p class="st-hint st-error" role="alert">Not a repository: {badRepos.join(", ")}</p> : null}
        </Field>
        <Field id="gh-sections" label="Sections">
          <div class="st-checks" id="gh-sections">
            {SECTION_DEFS.map((s) => (
              <label key={s.id} class="st-toggle">
                <input type="checkbox" checked={gh.sections?.[s.id] !== false} onChange={(e) => setGh({ sections: { [s.id]: e.currentTarget.checked } })} />
                {s.title}
              </label>
            ))}
          </div>
        </Field>
        <Field id="gh-limit" label="Items per section">
          <input id="gh-limit" class="st-field st-field--num" type="number" min="5" max="50" value={gh.limit} onChange={(e) => setGh({ limit: Number(e.currentTarget.value) || 25 })} />
        </Field>
      </section>

      <section class="st-card">
        <header class="st-card__head">
          <h2>Linear</h2>
          <label class="st-switch"><input type="checkbox" checked={ln.enabled === true} onChange={(e) => setLn({ enabled: e.currentTarget.checked })} /> Enabled</label>
        </header>
        <Field id="ln-mode" label="Connection" hint="Automatic uses a Linear API key secret when one exists, otherwise the Linear MCP server connected in OpenHands.">
          <select id="ln-mode" class="st-field" value={ln.mode} onChange={(e) => setLn({ mode: e.currentTarget.value })}>
            <option value="auto">Automatic</option>
            <option value="mcp">Linear MCP server</option>
            <option value="api">API key secret</option>
          </select>
        </Field>
        {ln.mode !== "api" ? (
          <Field id="ln-mcp" label="MCP server" hint={mcpNames.length ? null : "No MCP servers found. Connect Linear on the MCP page."}>
            <select id="ln-mcp" class="st-field" value={ln.mcpServer} onChange={(e) => setLn({ mcpServer: e.currentTarget.value })}>
              <option value="">Detect automatically</option>
              {mcpNames.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            {!mcpNames.length ? <button type="button" class="st-btn st-btn--sm st-mt" onClick={() => navigate("/mcp")}>Open MCP page</button> : null}
          </Field>
        ) : null}
        {ln.mode !== "mcp" ? (
          <Field id="ln-secret" label="API key secret">
            <SecretSelect id="ln-secret" value={ln.secretName} names={secretNames} candidates={LINEAR_SECRET_CANDIDATES} onChange={(v) => setLn({ secretName: v })}
              fallback={ln.mode === "auto" ? "using the Linear MCP server." : null} />
          </Field>
        ) : null}
      </section>

      <section class="st-card">
        <header class="st-card__head"><h2>Conversations</h2></header>
        <p class="st-muted">Action buttons start a conversation with your active agent profile. Status picks the working directory per repository.</p>
        <Field id="ws-map" label="Repository folders" hint="owner/repo = /absolute/path, one per line. Unmapped repositories match a registered workspace folder with the same name.">
          <textarea id="ws-map" class="st-field st-field--area" rows={3} value={mapText} placeholder="OpenHands/OpenHands = /Users/me/code/OpenHands" onInput={(e) => setMapText(e.currentTarget.value)} />
          <div class="st-row st-mt">
            <button type="button" class="st-btn st-btn--sm" onClick={saveMappings}>Save mappings</button>
            {workspaces.length ? <span class="st-muted st-small">{workspaces.length} registered workspace{workspaces.length === 1 ? "" : "s"} available for matching</span> : null}
          </div>
        </Field>
        <Field id="ws-default" label="Fallback folder" hint="Used when no repository folder matches. Empty means the Agent Server home directory.">
          <input id="ws-default" class="st-field" list="st-ws-list" value={cfg.workspaces.defaultDir} placeholder="/Users/me/code"
            onChange={(e) => store.updateConfig({ workspaces: { defaultDir: e.currentTarget.value.trim() } })} />
          <datalist id="st-ws-list">{workspaces.map((w) => <option key={w.path} value={w.path} />)}</datalist>
        </Field>
        <Field id="ws-worktree" label="Isolation">
          <label class="st-toggle">
            <input id="ws-worktree" type="checkbox" checked={cfg.workspaces.useWorktree !== false} onChange={(e) => store.updateConfig({ workspaces: { useWorktree: e.currentTarget.checked } })} />
            Run repository conversations in a new git worktree
          </label>
        </Field>
      </section>

      <section class="st-card">
        <header class="st-card__head">
          <h2>Todos</h2>
          <label class="st-switch">
            <input type="checkbox" checked={todos.showOnOverview !== false} onChange={(e) => setTodos({ showOnOverview: e.currentTarget.checked })} /> Show on Overview
          </label>
        </header>
        <Field id="td-title" label="Panel title">
          <input id="td-title" class="st-field" maxLength={40} defaultValue={todos.overviewTitle ?? "Today"} placeholder="Today"
            onChange={(e) => setTodos({ overviewTitle: e.currentTarget.value.trim() || "Today" })} />
        </Field>
        <Field id="td-include" label="Overview shows">
          <select id="td-include" class="st-field" value={todos.overviewInclude ?? "open"} onChange={(e) => setTodos({ overviewInclude: e.currentTarget.value })}>
            <option value="open">Doing, then To do</option>
            <option value="doing">Doing only</option>
          </select>
        </Field>
        <Field id="td-limit" label="Items on Overview">
          <input id="td-limit" class="st-field st-field--num" type="number" min="1" max="30" value={todos.overviewLimit ?? 8}
            onChange={(e) => setTodos({ overviewLimit: Math.max(1, Math.min(30, Number(e.currentTarget.value) || 8)) })} />
        </Field>
        <Field id="td-view" label="Todos tab opens in">
          <select id="td-view" class="st-field" value={todos.view === "board" ? "board" : "list"} onChange={(e) => setTodos({ view: e.currentTarget.value })}>
            <option value="list">List view</option>
            <option value="board">Board view</option>
          </select>
        </Field>
        <Field id="td-clear" label="Completed">
          <div class="st-row">
            <button type="button" class="st-btn st-btn--sm" disabled={!doneCount} onClick={() => store.clearDone()}>
              Clear {doneCount || ""} done
            </button>
          </div>
        </Field>
      </section>

      <section class="st-card">
        <header class="st-card__head"><h2>Refresh &amp; storage</h2></header>
        <Field id="rf-int" label="Auto-refresh" hint="Only while this page is visible.">
          <select id="rf-int" class="st-field" value={cfg.refresh.intervalMinutes} onChange={(e) => store.updateConfig({ refresh: { intervalMinutes: Number(e.currentTarget.value) } })}>
            {[2, 5, 10, 15, 30].map((m) => <option key={m} value={m}>Every {m} minutes</option>)}
          </select>
        </Field>
        <Field id="rf-stale" label="Reuse data for">
          <select id="rf-stale" class="st-field" value={cfg.refresh.staleMinutes} onChange={(e) => store.updateConfig({ refresh: { staleMinutes: Number(e.currentTarget.value) } })}>
            {[1, 2, 5, 10].map((m) => <option key={m} value={m}>{m} minute{m === 1 ? "" : "s"} before refetching on open</option>)}
          </select>
        </Field>
        <p class="st-muted st-small">
          Settings, todos and seen markers are saved to <code>~/{APP_DIR}/state.json</code> on the Agent Server. The latest dashboard snapshot is written to <code>snapshot.json</code> beside it so agents and the orchestrator can read it.
          {state.persist.status === "error" ? <span class="st-error"> {state.persist.error}</span> : null}
        </p>
      </section>
    </div>
  );
}
