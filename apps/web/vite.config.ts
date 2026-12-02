import { defineConfig, type UserConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// Dev: proxy /api to the loopback Fastify backend so the browser can call the
// API same-origin (matching production, where main.ts serves apps/web/dist).
const backend = process.env.NLO_DEV_BACKEND ?? "http://127.0.0.1:4870";

/**
 * Shared config (static object so vitest's mergeConfig can consume it).
 *
 * base: in production the SPA is served under the /nlo/ subpath of
 * https://ai.ismc.ir — the nginx vhost proxies /nlo/* (and /nlo/api/* →
 * /api/*) to the loopback server, which serves this dist. Builds therefore
 * use base "/nlo/" so Vite emits /nlo/assets/* URLs that resolve through
 * the proxy. Dev server and vitest keep base "/" (served at /, /api proxied
 * same-origin) — the callback form below overrides base only for `vite build`.
 */
export const sharedConfig: UserConfig = {
  base: "/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: backend,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
  },
};

export default defineConfig((env) => ({
  ...sharedConfig,
  // command: "build" | "serve" — "build" covers `vite build` (mode=production);
  // dev server and vitest both run as "serve".
  base: env.command === "build" ? "/nlo/" : "/",
}));
