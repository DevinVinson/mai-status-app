/* Imports the built bundle from a Blob URL in headless Chrome, exactly as
   Canvas does, mounts the page against a fake host and checks cleanup. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { chromium } from "playwright-core";

const chrome = process.env.CHROME_PATH ?? [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].find((p) => existsSync(p));
if (!chrome) throw new Error("No Chrome found for the Blob smoke test; set CHROME_PATH.");
const source = await readFile(resolve(import.meta.dirname, "../extension.js"), "utf8");
const browser = await chromium.launch({ executablePath: chrome, headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setContent("<!doctype html><main id='mount'></main>");
  const result = await page.evaluate(async (bundle) => {
    // No real network: GitHub calls must never leave this smoke test.
    window.fetch = async () => { throw new Error("network disabled in smoke test"); };
    const pages = new Map();
    const paths = [];
    const request = async ({ path }) => {
      paths.push(path);
      if (path === "/api/file/home") return { home: "/home/agent" };
      if (path.startsWith("/api/file/download")) throw Object.assign(new Error("404 Not Found"), { status: 404 });
      if (path.startsWith("/api/file/upload")) return {};
      if (path === "/api/settings/secrets") return { secrets: [] };
      if (path === "/api/bash/execute_bash_command") return { exit_code: 1, stdout: "" };
      throw new Error(`Unexpected request: ${path}`);
    };
    const host = {
      apiVersion: "1",
      extension: { name: "status", version: "0.1.0", resolvedRef: null },
      backend: { id: "smoke", kind: "local", orgId: null },
      agentServer: { request },
      navigate() {},
      registerPage(id, mount) { pages.set(id, mount); return () => pages.delete(id); },
    };
    const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }));
    try {
      const mod = await import(url);
      const deactivate = mod.activate(host);
      if (!pages.has("status")) throw new Error("status page was not registered");
      const container = document.querySelector("#mount");
      const dispose = pages.get("status")({ container, path: "", navigate() {} });
      await new Promise((r) => setTimeout(r, 300));
      const text = container.textContent;
      if (!text.includes("Needs your attention")) throw new Error(`overview did not render: ${text.slice(0, 200)}`);
      if (!text.includes("No GitHub token found")) throw new Error("token setup guidance did not render");
      if (!document.querySelector("style[data-canvas-app-style='status']")) throw new Error("styles not injected");
      dispose();
      const second = pages.get("status")({ container, path: "todos", navigate() {} });
      await new Promise((r) => setTimeout(r, 50));
      if (!container.textContent.includes("To do")) throw new Error("todos route did not render");
      second();
      deactivate();
      if (container.childElementCount || pages.size || document.querySelector("style[data-canvas-app-style]")) {
        throw new Error("cleanup left mounted state");
      }
      if (paths.some((p) => !p.startsWith("/") || p.startsWith("//"))) throw new Error("non root-relative request path");
      return { requests: paths.length };
    } finally {
      URL.revokeObjectURL(url);
    }
  }, source);
  if (errors.length) throw new Error(`page errors: ${errors.join("; ")}`);
  console.log(`Blob smoke OK: page registered, rendered overview and todos, cleaned up (${result.requests} Agent Server requests).`);
} finally {
  await browser.close();
}
