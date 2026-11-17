/* Provider registry. To add a watcher (e.g. Notion), implement the contract in
   ./types.js in a new module and append it here. Its config defaults are merged
   into the saved config automatically, its sections appear in Overview, and it
   gets its own tab. */

import { githubProvider } from "./github.js";
import { linearProvider } from "./linear.js";

export const PROVIDERS = [githubProvider, linearProvider];

export function providerById(id, providers = PROVIDERS) {
  return providers.find((p) => p.id === id) ?? null;
}
