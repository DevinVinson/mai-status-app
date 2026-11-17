import { render } from "preact";
import styles from "./styles.css";
import { App } from "./ui/App.jsx";
import { createAgent } from "./lib/agent.js";
import { createLocalCache } from "./lib/cache.js";
import { createStore } from "./store.js";
import { PROVIDERS } from "./providers/index.js";

const PAGE_ID = "status";
const PAGE_PATH = "status";

function installStyles() {
  const style = document.createElement("style");
  style.dataset.canvasAppStyle = "status";
  style.textContent = styles;
  document.head.append(style);
  return () => style.remove();
}

export function activate(host, { providers = PROVIDERS, fetchImpl } = {}) {
  if (host?.apiVersion !== "1") {
    throw new Error(`Status requires Canvas host API 1 (got ${host?.apiVersion ?? "none"}).`);
  }
  const appName = host.extension?.name ?? "status";
  const basePath = `/extensions/${appName}/${PAGE_PATH}`;

  // Activation-scoped: survives route remounts so tab switches are instant,
  // and is thrown away on disable, update, or backend switch.
  let store = null;
  let stopAutoRefresh = null;
  let mounts = 0;
  const getStore = () => {
    if (!store) {
      store = createStore({
        agent: createAgent(host),
        cache: createLocalCache(host.backend?.id ?? "default"),
        providers,
        ...(fetchImpl ? { fetchImpl } : {}),
      });
      const created = store;
      created.load().then(() => {
        if (store === created) created.refreshAll();
      });
    }
    return store;
  };

  const unregister = host.registerPage(PAGE_ID, ({ container, path, navigate }) => {
    const s = getStore();
    mounts += 1;
    stopAutoRefresh ??= s.startAutoRefresh();
    // Cached data paints immediately; this only refetches stale providers.
    if (s.state.loaded) s.refreshAll();

    const disposeStyles = installStyles();
    const root = document.createElement("div");
    root.className = "status-app";
    container.append(root);
    const go = navigate ?? host.navigate;
    render(<App store={s} path={path} navigate={go} basePath={basePath} />, root);

    return () => {
      render(null, root);
      root.remove();
      disposeStyles();
      mounts -= 1;
      if (mounts === 0) {
        // Keep the store (and its cache) for the next mount, but stop polling
        // while no Status page is on screen.
        stopAutoRefresh?.();
        stopAutoRefresh = null;
        store?.flush();
      }
    };
  });

  return () => {
    unregister();
    stopAutoRefresh?.();
    stopAutoRefresh = null;
    store?.dispose();
    store = null;
  };
}
