const base = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true", focusable: "false" };
const stroke = { stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" };

export const Icon = {
  issue: (p) => (
    <svg {...base} {...p}><circle cx="8" cy="8" r="6" {...stroke} /><circle cx="8" cy="8" r="1.5" fill="currentColor" /></svg>
  ),
  pr: (p) => (
    <svg {...base} {...p}><circle cx="4" cy="3.5" r="1.5" {...stroke} /><circle cx="4" cy="12.5" r="1.5" {...stroke} /><circle cx="12" cy="12.5" r="1.5" {...stroke} /><path d="M4 5v6M12 11V6.5A2 2 0 0 0 10 4.5H7.5M9 3 7.5 4.5 9 6" {...stroke} /></svg>
  ),
  draft: (p) => (
    <svg {...base} {...p}><circle cx="4" cy="3.5" r="1.5" {...stroke} /><circle cx="4" cy="12.5" r="1.5" {...stroke} /><circle cx="12" cy="12.5" r="1.5" {...stroke} /><path d="M4 5v6M12 5v1M12 8.5v1" {...stroke} /></svg>
  ),
  task: (p) => (
    <svg {...base} {...p}><rect x="2.5" y="2.5" width="11" height="11" rx="3" {...stroke} /><path d="m5.5 8 2 2 3-4" {...stroke} /></svg>
  ),
  refresh: (p) => (
    <svg {...base} {...p}><path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5v3h-3" {...stroke} /></svg>
  ),
  external: (p) => (
    <svg {...base} {...p}><path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" {...stroke} /></svg>
  ),
  more: (p) => (
    <svg {...base} {...p}><circle cx="3.5" cy="8" r="1.2" fill="currentColor" /><circle cx="8" cy="8" r="1.2" fill="currentColor" /><circle cx="12.5" cy="8" r="1.2" fill="currentColor" /></svg>
  ),
  chat: (p) => (
    <svg {...base} {...p}><path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5A1.5 1.5 0 0 1 12 11H7l-3 2.5V11a1.5 1.5 0 0 1-1.5-1.5Z" {...stroke} /></svg>
  ),
  check: (p) => (
    <svg {...base} {...p}><path d="m3.5 8.5 3 3 6-7" {...stroke} /></svg>
  ),
  x: (p) => (
    <svg {...base} {...p}><path d="m4 4 8 8M12 4l-8 8" {...stroke} /></svg>
  ),
  dot: (p) => (
    <svg {...base} {...p}><circle cx="8" cy="8" r="3.5" fill="currentColor" /></svg>
  ),
  plus: (p) => (
    <svg {...base} {...p}><path d="M8 3v10M3 8h10" {...stroke} /></svg>
  ),
  list: (p) => (
    <svg {...base} {...p}><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h0M2.5 8h0M2.5 12h0" {...stroke} /></svg>
  ),
  board: (p) => (
    <svg {...base} {...p}><rect x="2" y="2.5" width="3.5" height="11" rx="1" {...stroke} /><rect x="6.25" y="2.5" width="3.5" height="7" rx="1" {...stroke} /><rect x="10.5" y="2.5" width="3.5" height="9" rx="1" {...stroke} /></svg>
  ),
  bolt: (p) => (
    <svg {...base} {...p}><path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8Z" {...stroke} /></svg>
  ),
  trash: (p) => (
    <svg {...base} {...p}><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5" {...stroke} /></svg>
  ),
  chevron: (p) => (
    <svg {...base} {...p}><path d="m6 4 4 4-4 4" {...stroke} /></svg>
  ),
  comment: (p) => (
    <svg {...base} width="12" height="12" {...p}><path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5A1.5 1.5 0 0 1 12 11H7l-3 2.5V11a1.5 1.5 0 0 1-1.5-1.5Z" {...stroke} /></svg>
  ),
};
