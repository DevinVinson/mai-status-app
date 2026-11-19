# Status

A daily dashboard App for Agent Canvas. Status watches the GitHub and Linear work you care about, highlights what needs you, and turns any item into an agent conversation with one click. It also has a todo list with list and board views.

- **GitHub**: open issues you created in watched repositories, issues you created or commented on, your pull requests, and pull requests you are reviewing or have been asked to review. Shows CI state, review decision, unresolved review threads, merge conflicts and the latest comment.
- **Needs your attention**: failing CI, requested changes, unresolved threads, conflicts, ready-to-merge PRs, review requests, and urgent Linear issues.
- **New activity**: anything updated since you last looked, with the latest reply. Opening an item, starting a conversation on it, or "Mark all seen" clears it.
- **Action buttons**: *Fix CI*, *Address reviews*, */codereview*, *Work on it* and *Start conversation* create a conversation with your active agent profile, in the matching local repository (optionally in a new git worktree). Prompts never let the agent post on GitHub without asking you.
- **Ignored PRs**: choose **Ignore PR** in a PR’s actions menu to hide it from active lists, Overview and new activity counts. Find it in the collapsed **Ignored** section on GitHub and choose **Stop ignoring PR** to restore it. The ignore list persists across browsers; ignored PRs stay ignored when updated.
- **Linear** (optional): issues assigned to you, created by you, and subscribed to, through the Linear MCP server you already connected in OpenHands or a `LINEAR_API_KEY` secret.
- **Todos**: list and kanban views, drag and drop or keyboard moves, and "Add to todos" on any item. The Overview todo panel can be dismissed with its × (with Undo) and brought back with **Show todos** or **Settings → Todos**, where you also set its title, how many items it shows, whether it lists To do items or only Doing, and which view the Todos tab opens in.
- **Orchestrator** (preview): one click creates a scheduled OpenHands automation that checks your work every N minutes and messages you, through a channel you describe, only when something new needs you.

Status uses what OpenHands already has: secrets for tokens, connected MCP servers, your agent profile, and the Automation service. You never connect accounts inside the App.

## Setup

1. Install the App from this directory (Customize → Apps → Add app) and enable it.
2. GitHub works without setup if any of these exist, checked in order:
   - an OpenHands secret named `GITHUB_TOKEN`, `GITHUB_PERSONAL_ACCESS_TOKEN` (what the GitHub MCP integration stores), `GH_TOKEN`, `GITHUB_PAT` or `GITHUB_ACCESS_TOKEN`; or
   - an authenticated `gh` CLI on the Agent Server machine.
   A fine-grained token with read access to issues, pull requests, commit statuses and metadata is enough.
3. Optional: add watched repositories in **Settings**, map repositories to local folders (otherwise Status matches registered workspace folders by name), and turn on Linear.

## Performance

- The data store lives for the whole activation, so switching tabs (which Canvas implements as remounts) is instant.
- The last results and settings are mirrored in browser storage and painted before any network call on the next visit.
- Providers refresh in the background only when data is older than the reuse window (default 2 minutes), and every 5 minutes while the page is visible. Hidden tabs never poll.
- GitHub sections are aliased `search` fields in three GraphQL documents fetched in parallel, so a refresh is three concurrent requests regardless of how many sections are on. Review threads, the most expensive field, are only requested for your own PRs.

## Data

| Where | What |
| --- | --- |
| `~/.openhands/apps/status/state.json` (Agent Server) | Settings, todos, seen markers, recent launches, ignored PRs. Source of truth across browsers. |
| `~/.openhands/apps/status/snapshot.json` (Agent Server) | Latest dashboard snapshot, rewritten after each refresh. Agents and the orchestrator read it. |
| `~/.openhands/apps/status/orchestrator-state.json` | Written by the orchestrator automation, never by the App. |
| Browser `localStorage` (`canvas-app:status:<backend>:*`) | Cache of the above for instant paint. Never contains tokens. |

## Agent Server access

Everything goes through `host.agentServer.request()`.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/file/home`, `GET /api/file/download`, `POST /api/file/upload` | Read and write the files above. |
| `GET /api/settings/secrets`, `GET /api/settings/secrets/{name}` | Find and read the GitHub or Linear token. |
| `POST /api/bash/execute_bash_command` | Only the fixed command `gh auth token 2>/dev/null`, as a token fallback. |
| `GET /api/settings` (with `X-Expose-Secrets: encrypted`) | Locate the Linear MCP server config. Encrypted values are passed back unchanged. |
| `POST /api/mcp/test` | Call the Linear MCP server's read-only `list_issues` / `list_my_issues` tool. |
| `GET /api/agent-profiles`, `GET /api/workspaces`, `POST /api/conversations`, `PATCH /api/conversations/{id}` | Start, title and tag action conversations. |
| `/api/automation/v1/*` (ingress-routed) | Create, update, pause, run and delete the orchestrator. |

From the browser, Status also calls `https://api.github.com/graphql` and, in API-key mode, `https://api.linear.app/graphql` with the token it read.

### Security notes

- Tokens are read on demand and kept only in activation memory. They are never written to browser storage, the state files, or conversation prompts.
- The only shell command is the fixed `gh auth token` template. No user text reaches a command.
- Repository names are validated against `owner/repo` before they go into a GitHub search string.
- All remote text (titles, comments, labels) is rendered as text through Preact, never as HTML.
- Action prompts tell the agent not to push, comment, approve or change issues unless the action is explicitly about that (Fix CI and Address reviews push to the PR branch; Address reviews drafts replies for you instead of posting them).

## Adding a watcher

Providers are plain modules. To add Notion, Jira or anything else:

1. Create `src/providers/<name>.js` exporting an object that follows the contract in `src/providers/types.js`: `id`, `label`, `defaults`, `isEnabled(cfg)`, `load(ctx, cfg)` returning `{ sections, meta }` of normalized items, and `actions(item)` returning conversation prompts.
2. Append it to `PROVIDERS` in `src/providers/index.js`.

It then gets a tab, appears in Overview, Needs your attention and New activity, gets cached, refreshed and persisted, and its items get action buttons and "Add to todos". `ctx.agent` gives it secrets, fixed commands and Agent Server requests; throw `ProviderSetupError` with a `hint` to show setup guidance. Add a settings block in `src/ui/Settings.jsx` for its options.

## The orchestrator (preview)

**Automate → Create orchestrator** creates a prompt automation (`POST /api/automation/v1/preset/prompt`) on a cron schedule (15 minutes to 4 hours, in your timezone). Each run reads `state.json` and `snapshot.json`, refreshes the important facts itself with the GitHub CLI/API (and Linear if enabled), compares them with `orchestrator-state.json`, and sends one concise message through the channel you describe (for example "a Slack DM using the Slack MCP server") only if something is new. It never pushes, comments, approves or edits issues. You can pause, run now, update or delete it from the same page, or manage it under Automations.

## Build and verify

```sh
npm install
npm run check
node /path/to/canvas-extension-api/scripts/validate-extension.mjs .
```

`npm run check` builds `dist/extension.js`, verifies it is a single self-contained ESM entrypoint, copies it to `extension.js`, runs the unit tests (activation, routing, providers, caching, persistence, todos, conversation launch, cleanup, late responses), checks the artifact, and imports the bundle from a Blob URL in headless Chrome (`CHROME_PATH` to override).

### Local Canvas acceptance checklist

1. `npm run check`.
2. Install from the absolute path of this directory; confirm it starts disabled.
3. Enable it, open **Status**: Overview shows tiles and attention items; GitHub shows the token source and load time.
4. Start a *Start conversation* action; the conversation opens titled `Context · <ref>` and tagged `source: status-app`.
5. Add, move and delete a todo in list and board views. Hide the Overview todo panel, undo, then hide it and re-enable it from Settings → Todos.
6. Reload Canvas: data paints from cache, then refreshes.
7. Disable and re-enable the App; the page mounts and cleans up normally.

## Limitations

- Host API 1 has no WebSocket or push channel, so updates arrive by polling while the page is visible (and through the orchestrator when it is not).
- The Linear MCP path depends on the tool names Linear's hosted server exposes (`list_issues` or `list_my_issues`) and on its JSON output; the API-key path is more complete (it also lists subscribed issues).
- GitHub search returns at most 50 items per section.

## License

MIT, see [LICENSE](LICENSE).
