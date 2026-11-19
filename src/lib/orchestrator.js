/* The Status orchestrator: a prompt automation on the OpenHands Automation
   service that wakes every N minutes, checks what changed, and tells the user
   about anything important through a channel they choose.

   The Automation service is reached through the same ingress as the Agent
   Server (`/api/automation/*`), which is how Kanban Manager already manages its
   automation. If a deployment has no automation backend the calls fail and the
   UI shows it as unavailable. */

const BASE = "/api/automation/v1";
export const ORCHESTRATOR_NAME = "Status orchestrator";
export const FREQUENCIES = [15, 30, 60, 120, 240];

export function cronFor(minutes) {
  const m = Number(minutes) || 30;
  if (m < 60) return `*/${m} * * * *`;
  const hours = Math.round(m / 60);
  return hours <= 1 ? "0 * * * *" : `0 */${hours} * * *`;
}

export function orchestratorPrompt({ appDir, notify, config }) {
  const repos = config?.providers?.github?.watchedRepos ?? [];
  const linear = config?.providers?.linear?.enabled ? "Linear is enabled: also check Linear issues assigned to the user (Linear MCP tools or the LINEAR_API_KEY secret)." : "";
  const channel = String(notify ?? "").trim() ||
    "a connected messaging MCP server (for example Slack) if one is available. If none is, do not try to send anything; just record the findings";
  return `You are the Status orchestrator for the user's daily dashboard (the "Status" App in OpenHands Agent Canvas). You run on a schedule. Be fast and quiet.

Files (all under ${appDir}):
- state.json: the App's settings and todo list (read-only for you).
- snapshot.json: the dashboard's latest snapshot (read-only; may be stale).
- orchestrator-state.json: YOUR memory between runs. Create it if missing.

Each run:
1. Read the three files. Exclude pull requests listed in state.json ignored (match their url or ref) from all checks and notifications.
2. Get fresh facts with the GitHub CLI/API (use the GITHUB_TOKEN secret if gh is not authenticated):
   - the user's open pull requests: failing CI, "changes requested" reviews, new review comments, merge conflicts;
   - pull requests where the user's review is requested;
   - new comments on open issues the user created${repos.length ? `, especially in ${repos.join(", ")}` : ""}.
   ${linear}
3. Compare with orchestrator-state.json and keep ONLY items that are new or changed since you last notified (new failure, new review, new comment, new request).
4. If there is anything important, send ONE concise message to the user via ${channel}. One line per item with its link and why it matters. If nothing is new, send nothing.
5. Overwrite orchestrator-state.json with { "lastRunAt": <ISO time>, "notified": { "<url>": "<what you reported>" } }, keeping at most 200 entries.

Rules: never push code, comment on GitHub, approve, merge, or change Linear issues. Never include secrets in messages. Finish with a one-paragraph summary of what you found and whether you notified.`;
}

export function createOrchestrator(agent) {
  const req = (path, opts) => agent.request(`${BASE}${path}`, opts);

  return {
    async available() {
      try {
        await req("?limit=1");
        return true;
      } catch {
        return false;
      }
    },

    async get(id) {
      if (!id) return null;
      try {
        return await req(`/${id}`);
      } catch {
        return null;
      }
    },

    async runs(id, limit = 5) {
      const res = await req(`/${id}/runs?limit=${limit}`);
      return res?.runs ?? res?.items ?? (Array.isArray(res) ? res : []);
    },

    async create({ config, everyMinutes, notify }) {
      const appDir = await agent.appDir();
      const body = {
        name: ORCHESTRATOR_NAME,
        description: "Checks your Status dashboard on a schedule and notifies you about anything important.",
        prompt: orchestratorPrompt({ appDir, notify, config }),
        trigger: { type: "cron", schedule: cronFor(everyMinutes), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" },
        timeout: 900,
        enabled: true,
      };
      const created = await req("/preset/prompt", { method: "POST", body });
      if (!created?.id) throw new Error("The automation service returned no automation id");
      return created;
    },

    async update(id, { config, everyMinutes, notify, enabled }) {
      const body = {};
      if (everyMinutes) body.trigger = { type: "cron", schedule: cronFor(everyMinutes), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" };
      if (config) body.prompt = orchestratorPrompt({ appDir: await agent.appDir(), notify, config });
      if (typeof enabled === "boolean") body.enabled = enabled;
      return req(`/${id}`, { method: "PATCH", body });
    },

    runNow: (id) => req(`/${id}/dispatch`, { method: "POST", body: {} }),
    remove: (id) => req(`/${id}`, { method: "DELETE" }),
  };
}
