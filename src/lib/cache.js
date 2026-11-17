/* Browser-local cache, scoped by App and backend so switching Agent Server
   never shows another backend's data. Every access is guarded: storage can be
   disabled, full, or throw in private windows, and the App must still work. */

export function createLocalCache(backendId = "default", storage = safeStorage()) {
  const prefix = `canvas-app:status:${backendId}:`;
  return {
    get(key) {
      try {
        const raw = storage?.getItem(prefix + key);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        storage?.setItem(prefix + key, JSON.stringify(value));
      } catch {
        /* quota or disabled storage: the in-memory copy still works */
      }
    },
    remove(key) {
      try {
        storage?.removeItem(prefix + key);
      } catch {
        /* ignore */
      }
    },
  };
}

function safeStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Debounce with an explicit flush and cancel, for persistence on dispose. */
export function debounce(fn, wait) {
  let timer = null;
  let pendingArgs = null;
  const run = () => {
    timer = null;
    const args = pendingArgs;
    pendingArgs = null;
    if (args) fn(...args);
  };
  const debounced = (...args) => {
    pendingArgs = args;
    clearTimeout(timer);
    timer = setTimeout(run, wait);
  };
  debounced.flush = () => {
    if (timer) {
      clearTimeout(timer);
      run();
    }
  };
  debounced.cancel = () => {
    clearTimeout(timer);
    timer = null;
    pendingArgs = null;
  };
  return debounced;
}
