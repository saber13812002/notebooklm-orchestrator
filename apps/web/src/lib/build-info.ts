import { NLO_BASE } from "./base-path";

export interface BuildInfo {
  /** Semantic version from the root package.json (inlined at build time). */
  version: string;
  /** ISO timestamp of the build (inlined at build time; "local" in dev/tests). */
  builtAt: string;
  /** Short git commit SHA when known (inlined from CI/prod env; "" otherwise). */
  commit: string;
}

/**
 * Build/Release info surfaced in the UI footer and /api/health.
 *
 * `version` is inlined from the root package.json by Vite `define`
 * (see vite.config.ts) so it tracks the version that will be tagged.
 * `builtAt` is inlined at `vite build` time (Vite's `define` is evaluated
 * when the build runs), so the served bundle carries its own build time —
 * that is what lets you tell a fresh deploy apart from a cached one.
 * `commit` comes from the `NLO_COMMIT` env var, which the prod deploy
 * pipeline is expected to export (deploy.sh reads data/deployed-commit);
 * empty in local dev/tests, where it is meaningless.
 *
 * Dev server and vitest run in non-production mode, so values fall back to
 * the static "local" markers — the footer is still rendered, just honestly.
 */
const globalAny = globalThis as Record<string, unknown>;

const version =
  typeof globalAny.__NLO_VERSION__ === "string" && globalAny.__NLO_VERSION__
    ? (globalAny.__NLO_VERSION__ as string)
    : "dev";

const builtAt =
  typeof globalAny.__NLO_BUILT_AT__ === "string" && globalAny.__NLO_BUILT_AT__
    ? (globalAny.__NLO_BUILT_AT__ as string)
    : new Date().toISOString();

const commit =
  typeof globalAny.__NLO_COMMIT__ === "string" && globalAny.__NLO_COMMIT__ !== "local"
    ? (globalAny.__NLO_COMMIT__ as string)
    : "";

export const BUILD_INFO: BuildInfo = { version, builtAt, commit };

/** API base prefix — same /nlo split as NLO_BASE (production only). */
export const API_BASE: string = NLO_BASE;

export async function fetchBuildInfo(): Promise<BuildInfo | null> {
  try {
    const res = await fetch(`${API_BASE}/api/health`);
    if (!res.ok) return null;
    const body = (await res.json()) as { version?: unknown; builtAt?: unknown };
    return {
      version: typeof body.version === "string" ? body.version : BUILD_INFO.version,
      builtAt: typeof body.builtAt === "string" ? body.builtAt : BUILD_INFO.builtAt,
      commit: BUILD_INFO.commit,
    };
  } catch {
    return null;
  }
}
