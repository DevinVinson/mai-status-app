/* Thin wrapper around host.agentServer.request plus the few Agent Server
   operations Status needs. Everything goes through the host adapter, so Canvas
   picks the backend and supplies authentication; the App never sees a session
   key or a server origin. */

export const APP_DIR = ".openhands/apps/status";

function parse(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function createAgent(host) {
  const request = async (path, { method = "GET", body, headers } = {}) =>
    parse(await host.agentServer.request({ method, path, body, headers }));

  let homePromise = null;
  const home = () => {
    homePromise ??= request("/api/file/home").then((res) => {
      const dir = res?.home;
      if (typeof dir !== "string" || !dir) throw new Error("Agent Server did not report a home directory");
      return dir.replace(/\/+$/, "");
    });
    homePromise.catch(() => { homePromise = null; });
    return homePromise;
  };

  const appDir = async () => `${await home()}/${APP_DIR}`;

  async function readJson(name, fallback) {
    const path = `${await appDir()}/${name}`;
    try {
      const res = await request(`/api/file/download?path=${encodeURIComponent(path)}&_=${Date.now()}`, {
        headers: { "Cache-Control": "no-cache" },
      });
      if (res == null || res === "") return fallback;
      return typeof res === "string" ? JSON.parse(res) : res;
    } catch (error) {
      if (isNotFound(error)) return fallback;
      throw error;
    }
  }

  async function writeJson(name, value) {
    const path = `${await appDir()}/${name}`;
    const form = new FormData();
    form.append("file", new Blob([`${JSON.stringify(value, null, 2)}\n`], { type: "application/json" }), name);
    await request(`/api/file/upload?path=${encodeURIComponent(path)}`, { method: "POST", body: form });
    return path;
  }

  return {
    request,
    home,
    appDir,
    readJson,
    writeJson,

    async listSecretNames() {
      const res = await request("/api/settings/secrets");
      return (res?.secrets ?? []).map((s) => s?.name).filter((n) => typeof n === "string");
    },

    /* Secret values are read on demand and kept only in activation memory
       by callers; they are never written to browser storage. */
    async getSecret(name) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Invalid secret name: ${name}`);
      const value = await request(`/api/settings/secrets/${encodeURIComponent(name)}`);
      const text = typeof value === "string" ? value : value?.value;
      return typeof text === "string" ? text.trim().replace(/^"|"$/g, "") : "";
    },

    /* Runs one of the App's FIXED command templates. Callers must never pass
       user-controlled text; see README "Agent Server access". */
    async runFixedCommand(command, timeout = 20) {
      const res = await request("/api/bash/execute_bash_command", {
        method: "POST",
        body: { command, timeout },
      });
      return { exitCode: res?.exit_code ?? null, stdout: res?.stdout ?? "", stderr: res?.stderr ?? "" };
    },

    async activeAgentProfileId() {
      const res = await request("/api/agent-profiles");
      return res?.active_agent_profile_id ?? res?.profiles?.[0]?.id ?? null;
    },

    async listWorkspaces() {
      const res = await request("/api/workspaces");
      return (res?.workspaces ?? []).filter((w) => w && typeof w.path === "string");
    },

    /** Start a conversation from the user's active agent profile. */
    async startConversation({ text, workingDir, worktree = false, title, tags = {} }) {
      const agentProfileId = await this.activeAgentProfileId();
      if (!agentProfileId) throw new Error("No agent profile is configured. Set one up in Settings → Agents.");
      const dir = workingDir || (await home());
      const created = await request("/api/conversations", {
        method: "POST",
        body: {
          agent_profile_id: agentProfileId,
          workspace: { kind: "LocalWorkspace", working_dir: dir },
          worktree: Boolean(worktree),
          initial_message: { role: "user", content: [{ type: "text", text }], run: true },
          autotitle: !title,
          tags: { source: "status-app", ...tags },
        },
      });
      const id = created?.id;
      if (!id) throw new Error("Agent Server returned no conversation id");
      if (title) {
        request(`/api/conversations/${id}`, { method: "PATCH", body: { title } }).catch(() => {});
      }
      return id;
    },
  };
}

export function isNotFound(error) {
  const status = error?.status ?? error?.response?.status ?? error?.statusCode;
  return status === 404 || /\b404\b|not found/i.test(String(error?.message ?? ""));
}
