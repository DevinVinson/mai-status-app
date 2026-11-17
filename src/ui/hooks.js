import { useEffect, useRef, useState } from "preact/hooks";

export function useStore(store) {
  const [state, setState] = useState(store.state);
  useEffect(() => {
    setState(store.state);
    return store.subscribe(setState);
  }, [store]);
  return state;
}

/** Re-render every `ms` so relative times stay fresh. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function useMounted() {
  const ref = useRef(true);
  useEffect(() => () => { ref.current = false; }, []);
  return ref;
}

export function relativeTime(value, now = Date.now()) {
  const t = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(t)) return "";
  const s = Math.round((now - t) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(t).toLocaleDateString();
}

export function allItems(state, providerIds) {
  const seen = new Set();
  const out = [];
  for (const [id, r] of Object.entries(state.results)) {
    if (providerIds && !providerIds.includes(id)) continue;
    for (const s of r.sections ?? []) {
      for (const i of s.items) {
        if (seen.has(i.key)) continue;
        seen.add(i.key);
        out.push(i);
      }
    }
  }
  return out;
}

export function errorMessage(error) {
  return error?.message ?? String(error);
}
