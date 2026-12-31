import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Relative, so the built site works from any folder of a static host.
  base: "./",
  plugins: [
    react(),
    // A running demo leaves its fork's address and keys in public/; they must not end up in a built site.
    {
      name: "drop-demo-files",
      apply: "build",
      closeBundle: () =>
        ["demo.json", "list.json"].forEach((file) =>
          rmSync(fileURLToPath(new URL(`dist/${file}`, import.meta.url)), { force: true }),
        ),
    },
  ],
  // The page imports ../lib, shared with the relayer and scripts.
  server: { port: 5317, strictPort: true, host: "127.0.0.1", fs: { allow: [".."] } },
  define: { global: "globalThis" },
  build: { target: "es2022" },
});
