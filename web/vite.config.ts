import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // The page imports ../lib, shared with the relayer and scripts.
  server: { port: 5317, strictPort: true, host: "127.0.0.1", fs: { allow: [".."] } },
  define: { global: "globalThis" },
  build: { target: "es2022" },
});
