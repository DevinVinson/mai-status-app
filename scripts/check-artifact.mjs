import { readFile, readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const manifest = JSON.parse(await readFile(resolve(root, "canvas-extension.json"), "utf8"));
const source = await readFile(resolve(root, manifest.entrypoint), "utf8");
const dist = await readFile(resolve(root, "dist", "extension.js"), "utf8").catch(() => null);

await stat(resolve(root, manifest.icon));
if (!/export\s*\{[^}]*\bactivate\b[^}]*\}/.test(source)) throw new Error("extension.js must export activate(host).");
if (/^\s*import\s+[^(]/m.test(source) || /\bimport\s*\(/.test(source)) throw new Error("extension.js must not import external modules.");
if (/\brequire\(|process\.env|__dirname/.test(source)) throw new Error("extension.js references Node globals.");
if (/sourceMappingURL/.test(source)) throw new Error("extension.js must not reference a source map.");
if (dist !== null && dist !== source) throw new Error("extension.js is out of date with dist/extension.js; run npm run build.");
if (!source.includes(".status-app")) throw new Error("scoped styles are missing from the bundle.");
const distFiles = await readdir(resolve(root, "dist")).catch(() => []);
if (distFiles.length > 1) throw new Error(`dist/ must contain exactly one file, found: ${distFiles.join(", ")}`);
if (/ghp_[A-Za-z0-9]{20,}|X-Session-API-Key/i.test(source)) throw new Error("bundle appears to embed a credential or session header.");
console.log(`Artifact check OK: ${manifest.entrypoint} is a single self-contained App entrypoint (${(source.length / 1024).toFixed(1)} KB).`);
