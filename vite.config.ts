import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const backend = `http://127.0.0.1:${process.env.PORT ?? "3000"}`;

export default defineConfig({
  root: fileURLToPath(new URL("./client", import.meta.url)),
  envDir: false,
  envPrefix: [],
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL("./dist/client", import.meta.url)),
    emptyOutDir: true,
  },
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": backend,
      "/healthz": backend,
    },
  },
});
