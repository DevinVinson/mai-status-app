/* Linear provider.

   Two transports, chosen by `mode`:
   - "mcp": reuse the Linear MCP server already connected in OpenHands. The
     Agent Server's `POST /api/mcp/test` connects with the stored config
     (encrypted values are round-tripped, never decrypted in the browser) and
     invokes one read-only tool. No extra setup for the user.
   - "api": a LINEAR_API_KEY secret and one GraphQL request. Faster, and
     richer data (subscriptions, priorities) in a single round trip.
   "auto" prefers the API key when present and otherwise uses MCP. */

import { attentionFirst } from "./types.js";
import { ProviderSetupError } from "./github.js";

const LINEAR_GRAPHQL = "https://api.linear.app/graphql";
export const LINEAR_SECRET_CANDIDATES = ["LINEAR_API_KEY", "LINEAR_TOKEN", "linear_api_key"];
const OPEN = `state: { type: { nin: ["completed", "canceled"] } }`;

const FIELDS = `fragment F on Issue {
  id identifier title url priority priorityLabel updatedAt createdAt
  state { name type color }
  team { key name }
  assignee { name }
  creator { name }
  labels(first: 4) { nodes { name color } }
}`;

export function buildLinearQuery(limit = 30) {
  const n = Math.max(5, Math.min(50, Number(limit) || 30));
  return `query StatusLinear {
  viewer {
    name
    assignedIssues(first: ${n}, orderBy: updatedAt, filter: { ${OPEN} }) { nodes { ...F } }
    createdIssues(first: ${n}, orderBy: updatedAt, filter: { ${OPEN} }) { nodes { ...F } }
  }
  subscribed: issues(first: ${n}, orderBy: updatedAt, filter: { subscribers: { isMe: { eq: true } }, ${OPEN} }) { nodes { ...F } }
}
${FIELDS}`;
}

function priorityAttention(item) {
  if (item.priorityValue === 1) return "Urgent";
  if (item.priorityValue === 2 && item.reasons.includes("assigned")) return "High priority";
  return null;
}

export function linearItem(raw, reason) {
  const identifier = raw.identifier ?? raw.id ?? "";
  const stateName = typeof raw.state === "string" ? raw.state : raw.state?.name ?? raw.status ?? "";
  const priorityValue = typeof raw.priority === "number" ? raw.priority : typeof raw.priority?.value === "number" ? raw.priority.value : null;
  const team = raw.team?.key ?? raw.teamKey ?? (typeof raw.team === "string" ? raw.team : String(identifier).split("-")[0]);
  const item = {
    key: `linear:${raw.id ?? identifier}`,
    provider: "linear",
    kind: "task",
    id: raw.id ?? identifier,
    title: raw.title ?? "(untitled)",
    url: raw.url ?? "",
    ref: identifier,
    container: team || "",
    state: stateName,
    stateType: raw.state?.type ?? null,
    stateColor: raw.state?.color ?? null,
    author: raw.creator?.name ?? raw.createdBy ?? "",
    assignee: raw.assignee?.name ?? (typeof raw.assignee === "string" ? raw.assignee : ""),
    updatedAt: raw.updatedAt ?? raw.updated_at ?? raw.createdAt ?? new Date(0).toISOString(),
    reasons: [reason],
    labels: (raw.labels?.nodes ?? (Array.isArray(raw.labels) ? raw.labels : [])).map((l) => (typeof l === "string" ? { name: l } : { name: l.name, color: l.color })),
    priority: raw.priorityLabel ?? (typeof raw.priority === "object" ? raw.priority?.name : null) ?? null,
    priorityValue,
  };
  const reasonText = priorityAttention(item);
  return { ...item, attention: Boolean(reasonText), attentionReason: reasonText };
}

function mergeInto(map, nodes, reason) {
  for (const raw of nodes ?? []) {
    if (!raw) continue;
    const item = linearItem(raw, reason);
    const existing = map.get(item.key);
    if (existing) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
    } else {
      map.set(item.key, item);
    }
  }
}

export function linearSections(data) {
  const assigned = new Map();
  mergeInto(assigned, data?.viewer?.assignedIssues?.nodes, "assigned");
  const created = new Map();
  mergeInto(created, data?.viewer?.createdIssues?.nodes, "created");
  for (const key of assigned.keys()) created.delete(key);
  const subscribed = new Map();
  mergeInto(subscribed, data?.subscribed?.nodes, "subscribed");
  for (const key of [...assigned.keys(), ...created.keys()]) subscribed.delete(key);
  return [
    { id: "assigned", title: "Assigned to you", items: attentionFirst([...assigned.values()]) },
    { id: "created", title: "Created by you", items: attentionFirst([...created.values()]) },
    { id: "subscribed", title: "Subscribed", description: "Issues you follow or commented on.", items: attentionFirst([...subscribed.values()]) },
  ];
}

/* ---------------------------------------------------------------- MCP */

function isRecord(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

/** Name-keyed MCP server map from GET /api/settings, tolerant of both shapes. */
export function mcpServersFromSettings(settings) {
  const raw = settings?.agent_settings?.mcp_config ?? settings?.mcp_config ?? {};
  const map = isRecord(raw?.mcpServers) ? raw.mcpServers : raw;
  if (!isRecord(map)) return {};
  return Object.fromEntries(Object.entries(map).filter(([, v]) => isRecord(v)));
}

export function findLinearServer(servers, preferred) {
  const entries = Object.entries(servers);
  if (preferred && servers[preferred]) return [preferred, servers[preferred]];
  return entries.find(([name, s]) => /linear/i.test(name) || /linear\.app/i.test(String(s.url ?? ""))) ?? null;
}

export function toTestServer(server) {
  const transport = server.transport ?? server.type;
  if (server.command || transport === "stdio") {
    return {
      type: "stdio",
      command: server.command,
      ...(server.args?.length ? { args: server.args } : {}),
      ...(isRecord(server.env) && Object.keys(server.env).length ? { env: server.env } : {}),
    };
  }
  return {
    type: transport === "sse" ? "sse" : "http",
    url: server.url,
    ...(isRecord(server.headers) && Object.keys(server.headers).length ? { headers: server.headers } : {}),
    ...(server.auth ? { auth: server.auth } : {}),
  };
}

/** Pull an issue list out of whatever text an MCP tool returned. */
export function parseMcpIssues(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    const match = String(text).match(/[[{][\s\S]*[\]}]/);
    if (!match) return null;
    try {
      value = JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
  const candidates = [value, value?.issues, value?.nodes, value?.data?.issues, value?.data?.issues?.nodes, value?.results, value?.items];
  const list = candidates.find((c) => Array.isArray(c));
  return list ? list.filter((i) => isRecord(i) && (i.title || i.identifier)) : null;
}

async function mcpCall(ctx, name, server, toolCall) {
  const res = await ctx.agent.request("/api/mcp/test", {
    method: "POST",
    body: { name, server: toTestServer(server), timeout: 45, ...(toolCall ? { tool_call: toolCall } : {}) },
  });
  if (!res?.ok) throw new Error(`Linear MCP unavailable: ${res?.error ?? "connection failed"}`);
  return res;
}

async function loadViaMcp(ctx, cfg) {
  const settings = await ctx.agent.request("/api/settings", { headers: { "X-Expose-Secrets": "encrypted" } });
  const found = findLinearServer(mcpServersFromSettings(settings), cfg.mcpServer);
  if (!found) {
    throw new ProviderSetupError(
      "No Linear MCP server is connected.",
      "Connect Linear from the MCP page in OpenHands, or add a LINEAR_API_KEY secret.",
    );
  }
  const [name, server] = found;
  const toolsKey = `linear:mcp-tools:${name}`;
  let tools = ctx.memo.get(toolsKey);
  if (!tools) {
    tools = (await mcpCall(ctx, name, server)).tools ?? [];
    ctx.memo.set(toolsKey, tools);
  }
  const limit = Math.max(5, Math.min(50, Number(cfg.limit) || 30));
  const tool = tools.includes("list_my_issues")
    ? { name: "list_my_issues", arguments: { limit } }
    : tools.includes("list_issues")
      ? { name: "list_issues", arguments: { assignee: "me", limit, orderBy: "updatedAt" } }
      : null;
  if (!tool) throw new Error(`The "${name}" MCP server has no list_issues tool.`);
  const res = await mcpCall(ctx, name, server, tool);
  const result = res.tool_result;
  if (!result || result.is_error) throw new Error(`Linear MCP ${tool.name} failed: ${String(result?.text ?? "no result").slice(0, 200)}`);
  const issues = parseMcpIssues(result.text);
  if (!issues) throw new Error("Could not read the Linear MCP response.");
  const open = issues.filter((i) => !/^(done|completed|canceled|cancelled|duplicate)$/i.test(String(i.state?.type ?? i.state?.name ?? i.state ?? i.status ?? "")));
  const map = new Map();
  mergeInto(map, open, "assigned");
  return {
    sections: [{ id: "assigned", title: "Assigned to you", items: attentionFirst([...map.values()]) }],
    meta: { transport: `MCP · ${name}` },
  };
}

async function loadViaApi(ctx, cfg, key) {
  const res = await ctx.fetch(LINEAR_GRAPHQL, {
    method: "POST",
    // Personal API keys are sent bare; OAuth access tokens need "Bearer".
    headers: { Authorization: /^lin_api_/.test(key) ? key : `Bearer ${key.replace(/^Bearer\s+/i, "")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: buildLinearQuery(cfg.limit) }),
    signal: ctx.signal,
  });
  if (res.status === 401 || res.status === 403) {
    ctx.memo.delete("linear:key");
    throw new ProviderSetupError("Linear rejected the API key.", "Update the LINEAR_API_KEY secret, then refresh.");
  }
  if (!res.ok) throw new Error(`Linear API error ${res.status}`);
  const body = await res.json();
  if (body.errors?.length && !body.data) throw new Error(body.errors.map((e) => e.message).join("; "));
  return { sections: linearSections(body.data), meta: { viewer: body.data?.viewer?.name ?? null, transport: "API key" } };
}

async function apiKey(ctx, cfg) {
  if (ctx.memo.has("linear:key")) return ctx.memo.get("linear:key");
  const names = await ctx.agent.listSecretNames();
  const name = [cfg.secretName, ...LINEAR_SECRET_CANDIDATES].filter(Boolean).find((n) => names.includes(n));
  const key = name ? await ctx.agent.getSecret(name) : "";
  if (key) ctx.memo.set("linear:key", key);
  return key;
}

function prompts(item) {
  const ref = `Linear issue ${item.ref} (${item.url})`;
  return {
    context: `Load context on ${ref}: "${item.title}".

Use the Linear MCP tools (or the Linear API) to read the issue, its comments, sub-issues and any linked pull requests. Then give me a short brief: current state, blockers, open questions and suggested next steps. Don't change anything in Linear or the code yet; wait for my instructions.`,
    implement: `Work on ${ref}: "${item.title}".

Read the issue and comments with the Linear MCP tools, find the relevant code, and propose a plan first. Once I confirm, implement it on a new branch with tests and open a draft pull request that mentions ${item.ref}. Don't change the Linear issue status unless I ask.`,
  };
}

export const linearProvider = {
  id: "linear",
  label: "Linear",
  defaults: { enabled: false, mode: "auto", secretName: "LINEAR_API_KEY", mcpServer: "", limit: 30 },
  isEnabled: (cfg) => cfg?.enabled === true,

  async load(ctx, cfg) {
    if (cfg.mode !== "mcp") {
      const key = await apiKey(ctx, cfg);
      if (key) return loadViaApi(ctx, cfg, key);
      if (cfg.mode === "api") {
        throw new ProviderSetupError("No Linear API key found.", "Add a LINEAR_API_KEY secret in Settings → Secrets.");
      }
    }
    return loadViaMcp(ctx, cfg);
  },

  actions(item) {
    const p = prompts(item);
    return [
      { id: "implement", label: "Work on it", type: "conversation", prompt: p.implement, title: `${item.ref} · ${item.title}`.slice(0, 80) },
      { id: "context", label: "Start conversation", type: "conversation", prompt: p.context, title: `Context · ${item.ref}` },
    ];
  },

  repoFor: () => null,
};
