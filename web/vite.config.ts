import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const api = "http://localhost:3000";

export default defineConfig({
  plugins: [react()],
  // The dashboard is served by the API at /app/
  base: "/app/",
  build: { outDir: "../public/app", emptyOutDir: true },
  server: {
    // In development, forward API and status-page requests to the Express server.
    proxy: {
      "/auth": api,
      "/monitors": api,
      "/status": api,
      "^/s/": api,
      "/assets": api,
      "/health": api,
    },
  },
  test: { environment: "jsdom" },
});