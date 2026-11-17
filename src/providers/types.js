/* The provider contract. Adding a watcher (Notion, Jira, Sentry, ...) means
   writing one module that exports an object of this shape and listing it in
   providers/index.js. Nothing else in the App is provider-specific.

   @typedef {object} StatusItem      normalized row rendered by every view
   @property {string} key            globally unique, stable: "<provider>:<id>"
   @property {string} provider       provider id
   @property {"issue"|"pr"|"task"} kind
   @property {string} title
   @property {string} url            canonical web URL
   @property {string} [ref]          short reference, e.g. "owner/repo#12" or "ENG-42"
   @property {string} [container]    repo / team / database
   @property {string} [state]        open | closed | merged | draft | provider state name
   @property {string} [author]
   @property {string} updatedAt      ISO timestamp; drives "new activity"
   @property {string[]} [reasons]    why it is listed: created, commented, review-requested, ...
   @property {{name:string,color?:string}[]} [labels]
   @property {"success"|"failure"|"pending"|null} [ci]
   @property {"approved"|"changes_requested"|"review_required"|null} [review]
   @property {number} [comments]
   @property {number} [unresolvedThreads]
   @property {{author:string,text:string,at:string}|null} [lastComment]
   @property {string} [branch]
   @property {string} [priority]
   @property {boolean} [attention]   true when the user likely needs to act now
   @property {string} [attentionReason]

   @typedef {object} StatusSection
   @property {string} id
   @property {string} title
   @property {string} [description]
   @property {StatusItem[]} items

   @typedef {object} ProviderContext
   @property {ReturnType<import("../lib/agent.js").createAgent>} agent
   @property {AbortSignal} signal
   @property {Map<string, unknown>} memo   activation-scoped memory (tokens, ids)
   @property {typeof fetch} fetch

   @typedef {object} StatusAction
   @property {string} id
   @property {string} label
   @property {"conversation"} type
   @property {string} prompt
   @property {string} [title]           conversation title
   @property {boolean} [primary]

   @typedef {object} StatusProvider
   @property {string} id
   @property {string} label
   @property {object} defaults                       provider config defaults
   @property {(cfg:object)=>boolean} isEnabled
   @property {(ctx:ProviderContext, cfg:object)=>Promise<{sections:StatusSection[], meta?:object}>} load
   @property {(item:StatusItem, cfg:object)=>StatusAction[]} actions
   @property {(item:StatusItem, cfg:object)=>string|null} [repoFor]  repo used to pick a workspace
*/

export const PROVIDER_CONTRACT_VERSION = 1;

export function attentionFirst(items) {
  return [...items].sort((a, b) => {
    if (Boolean(b.attention) !== Boolean(a.attention)) return b.attention ? 1 : -1;
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });
}
