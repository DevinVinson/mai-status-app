import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: { jsx: "automatic", jsxImportSource: "preact" },
  test: { environment: "jsdom", include: ["test/**/*.test.{js,jsx}"] },
  plugins: [
    {
      name: "css-as-text",
      transform(code, id) {
        if (id.endsWith(".css")) return { code: `export default ${JSON.stringify(code)};`, map: null };
        return null;
      },
    },
  ],
});
