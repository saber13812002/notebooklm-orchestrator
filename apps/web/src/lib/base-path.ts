/**
 * Base path for the SPA's React Router.
 *
 * In production the panel is served under https://ai.ismc.ir/nlo/ — nginx
 * proxies the prefix to the loopback NLO server, and the Vite build emits
 * /nlo/-prefixed asset URLs. BrowserRouter therefore needs a matching
 * basename so client-side links (/settings, /jobs/:id, ...) resolve to
 * /nlo/settings, /nlo/jobs/:id, ... instead of escaping the /nlo prefix
 * and landing on the RAG Next.js app at the domain root.
 *
 * Local dev (`vite` dev server) serves at /, so dev keeps basename "/"
 * — same split as Vite's `base` in vite.config.ts (build-only "/nlo/").
 * Vite inlines __MODE__ at build time; vitest runs as "test" mode (dev).
 */
export const NLO_BASE: string =
  typeof process !== "undefined" && process.env?.VITE_ROUTER_BASE
    ? process.env.VITE_ROUTER_BASE
    : import.meta.env.MODE === "production"
      ? "/nlo"
      : "/";
