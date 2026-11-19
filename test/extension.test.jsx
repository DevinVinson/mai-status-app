import { afterEach, describe, expect, it, vi } from "vitest";
import { activate } from "../src/extension.jsx";
import { fakeServer, flush, githubFetch } from "./fixtures.js";

function makeHost(server = fakeServer()) {
  const pages = new Map();
  const host = {
    apiVersion: "1",
    extension: { name: "status", version: "0.1.0", resolvedRef: null },
    backend: { id: `test-${Math.random()}`, kind: "local", orgId: null },
    agentServer: { request: server.request },
    navigate: vi.fn(),
    registerPage: vi.fn((id, mount) => {
      if (pages.has(id)) throw new Error("duplicate");
      pages.set(id, mount);
      return () => pages.delete(id);
    }),
  };
  return { host, pages, server };
}

async function settle() {
  for (let i = 0; i < 40; i += 1) await flush();
}

afterEach(() => {
  document.body.innerHTML = "";
  document.head.querySelectorAll("style[data-canvas-app-style]").forEach((s) => s.remove());
});

describe("activation", () => {
  it("registers exactly the declared page and unregisters on deactivate", () => {
    const { host, pages } = makeHost();
    const deactivate = activate(host, { fetchImpl: githubFetch() });
    expect(host.registerPage).toHaveBeenCalledTimes(1);
    expect([...pages.keys()]).toEqual(["status"]);
    deactivate();
    expect(pages.size).toBe(0);
  });

  it("fails clearly on an unsupported host API", () => {
    expect(() => activate({ apiVersion: "2" })).toThrow(/host API 1/);
  });
});

describe("page", () => {
  it("renders the overview with attention items and cleans up on unmount", async () => {
    const { host, pages, server } = makeHost();
    const deactivate = activate(host, { fetchImpl: githubFetch() });
    const container = document.createElement("div");
    document.body.append(container);
    const dispose = pages.get("status")({ container, path: "", navigate: vi.fn() });
    expect(document.head.querySelector('style[data-canvas-app-style="status"]')).not.toBeNull();
    await settle();
    expect(container.textContent).toContain("Needs your attention");
    expect(container.textContent).toContain("CI failing");
    expect(container.textContent).toContain("Review requested");
    for (const call of server.calls) expect(call.path.startsWith("/") && !call.path.startsWith("//")).toBe(true);
    dispose();
    expect(container.childElementCount).toBe(0);
    expect(document.head.querySelector('style[data-canvas-app-style="status"]')).toBeNull();
    deactivate();
  });

  it("routes nested paths to tabs and shows a not-found state", async () => {
    const { host, pages } = makeHost();
    const deactivate = activate(host, { fetchImpl: githubFetch() });
    const container = document.createElement("div");
    let dispose = pages.get("status")({ container, path: "todos", navigate: vi.fn() });
    await settle();
    expect(container.querySelector('[aria-current="page"]').textContent).toContain("Todos");
    dispose();
    dispose = pages.get("status")({ container, path: "nope", navigate: vi.fn() });
    expect(container.textContent).toContain("Page not found");
    dispose();
    deactivate();
  });

  it("navigates between tabs through the Canvas navigate function", async () => {
    const { host, pages } = makeHost();
    const deactivate = activate(host, { fetchImpl: githubFetch() });
    const container = document.createElement("div");
    const navigate = vi.fn();
    const dispose = pages.get("status")({ container, path: "", navigate });
    [...container.querySelectorAll(".st-tab")].find((b) => b.textContent.startsWith("Settings")).click();
    expect(navigate).toHaveBeenCalledWith("/extensions/status/status/settings");
    dispose();
    deactivate();
  });

  it("shows token setup guidance instead of crashing", async () => {
    const { host, pages } = makeHost(fakeServer({ secrets: {} }));
    const deactivate = activate(host, { fetchImpl: githubFetch() });
    const container = document.createElement("div");
    const dispose = pages.get("status")({ container, path: "github", navigate: vi.fn() });
    await settle();
    expect(container.querySelector('[role="alert"]').textContent).toContain("No GitHub token found");
    dispose();
    deactivate();
  });

  it("moves an ignored PR into a collapsed section and restores it", async () => {
    const { host, pages } = makeHost();
    const deactivate = activate(host, { fetchImpl: githubFetch() });
    const container = document.createElement("div");
    document.body.append(container);
    let dispose = pages.get("status")({ container, path: "github", navigate: vi.fn() });
    await settle();
    const row = container.querySelector("#st-sec-prs").closest("section").querySelector(".st-item");
    const title = row.querySelector(".st-ref").textContent;
    row.querySelector('[aria-haspopup="menu"]').click();
    await flush();
    [...row.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.trim() === "Ignore PR").click();
    await flush();
    const ignored = container.querySelector("#st-sec-ignored").closest("section");
    expect(ignored.querySelector('[aria-expanded="false"]')).not.toBeNull();
    expect(ignored.querySelector(".st-item")).toBeNull();
    expect(container.querySelector("#st-sec-prs").closest("section").textContent).not.toContain(title);
    dispose();
    dispose = pages.get("status")({ container, path: "", navigate: vi.fn() });
    await flush();
    expect(container.querySelector(".st-overview__main").textContent).not.toContain(title);
    dispose();
    dispose = pages.get("status")({ container, path: "github", navigate: vi.fn() });
    await settle();
    container.querySelector("#st-sec-ignored").closest("section").querySelector("button").click();
    await flush();
    const ignoredRow = container.querySelector("#st-sec-ignored").closest("section").querySelector(".st-item");
    ignoredRow.querySelector('[aria-haspopup="menu"]').click();
    await flush();
    [...ignoredRow.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.trim() === "Stop ignoring PR").click();
    await flush();
    expect(container.querySelector("#st-sec-ignored")).toBeNull();
    expect(container.querySelector("#st-sec-prs").closest("section").textContent).toContain(title);
    dispose();
    deactivate();
  });

  it("adds a todo from the list view", async () => {
    const { host, pages } = makeHost();
    const deactivate = activate(host, { fetchImpl: githubFetch() });
    const container = document.createElement("div");
    document.body.append(container);
    const dispose = pages.get("status")({ container, path: "todos", navigate: vi.fn() });
    await settle();
    const input = container.querySelector('input[aria-label="New todo"]');
    input.value = "Write release notes";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    input.form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    expect(container.textContent).toContain("Write release notes");
    dispose();
    deactivate();
  });

  it("does not update the DOM after unmount when a request resolves late", async () => {
    let release;
    const server = fakeServer();
    const slow = vi.fn(async (...args) => {
      await new Promise((r) => { release = r; });
      return githubFetch()(...args);
    });
    const { host, pages } = makeHost(server);
    const deactivate = activate(host, { fetchImpl: slow });
    const container = document.createElement("div");
    const dispose = pages.get("status")({ container, path: "", navigate: vi.fn() });
    await settle();
    dispose();
    deactivate();
    release?.();
    await settle();
    expect(container.childElementCount).toBe(0);
  });
  it("dismisses the Overview todo panel, undoes it, and reopens it from Settings", async () => {
    const { host, pages } = makeHost();
    const deactivate = activate(host, { fetchImpl: githubFetch() });
    const container = document.createElement("div");
    document.body.append(container);
    let dispose = pages.get("status")({ container, path: "", navigate: vi.fn() });
    await settle();
    expect(container.querySelector('aside[aria-label="Todos"]')).not.toBeNull();

    container.querySelector('button[aria-label="Hide todos from Overview"]').click();
    await flush();
    expect(container.querySelector('aside[aria-label="Todos"]')).toBeNull();
    expect(container.querySelector(".st-overview--full")).not.toBeNull();
    expect(container.textContent).toContain("Todos hidden from Overview");

    [...container.querySelectorAll(".st-toast button")].find((b) => b.textContent === "Undo").click();
    await flush();
    expect(container.querySelector('aside[aria-label="Todos"]')).not.toBeNull();

    container.querySelector('button[aria-label="Hide todos from Overview"]').click();
    await flush();
    [...container.querySelectorAll(".st-overview__bar button")][0].click();
    await flush();
    expect(container.querySelector('aside[aria-label="Todos"]')).not.toBeNull();
    dispose();

    dispose = pages.get("status")({ container, path: "settings", navigate: vi.fn() });
    await flush();
    const toggle = [...container.querySelectorAll(".st-card__head")].find((h) => h.textContent.includes("Todos")).querySelector("input");
    expect(toggle.checked).toBe(true);
    toggle.click();
    await flush();
    dispose();
    dispose = pages.get("status")({ container, path: "", navigate: vi.fn() });
    await flush();
    expect(container.querySelector('aside[aria-label="Todos"]')).toBeNull();
    expect(container.querySelector(".st-overview__bar").textContent).toContain("Show todos");
    dispose();
    deactivate();
  });

  it("limits and filters the Overview todo panel from settings", async () => {
    const { host, pages } = makeHost();
    const deactivate = activate(host, { fetchImpl: githubFetch() });
    const container = document.createElement("div");
    const dispose = pages.get("status")({ container, path: "", navigate: vi.fn() });
    await settle();
    // Drive the store through the UI's quick-add, then change config.
    const input = container.querySelector('aside input[aria-label="New todo"]');
    for (const title of ["one", "two", "three"]) {
      input.value = title;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await flush();
      input.form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await flush();
    }
    expect(container.querySelectorAll("aside .st-todo")).toHaveLength(3);
    dispose();
    // Re-mount on Settings and set the limit to 2.
    const d2 = pages.get("status")({ container, path: "settings", navigate: vi.fn() });
    await flush();
    const limit = container.querySelector("#td-limit");
    limit.value = "2";
    limit.dispatchEvent(new Event("change", { bubbles: true }));
    const include = container.querySelector("#td-include");
    expect(include.value).toBe("open");
    d2();
    const d3 = pages.get("status")({ container, path: "", navigate: vi.fn() });
    await flush();
    expect(container.querySelectorAll("aside .st-todo")).toHaveLength(2);
    expect(container.querySelector("aside").textContent).toContain("+1 more");
    d3();
    deactivate();
  });
});
