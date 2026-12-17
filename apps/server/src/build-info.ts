import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface ServerBuildInfo {
  /** Semantic version from the root package.json (single source of truth). */
  version: string;
  /** Short (7-char) git commit SHA of the deployed code, when knowable. */
  commit: string;
}

function readRootPackageVersion(): string {
  try {
    const root = fileURLToPath(new URL("../../../../package.json", import.meta.url));
    const parsed = JSON.parse(readFileSync(root, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function readDeployedCommit(): string {
  try {
    const f = fileURLToPath(new URL("../../../data/deployed-commit", import.meta.url));
    if (!existsSync(f)) return "";
    const raw = readFileSync(f, "utf8").trim();
    return raw.split(/\s+/)[0] ?? "";
  } catch {
    return "";
  }
}

function readGitHead(): string {
  try {
    const f = fileURLToPath(new URL("../../../.git/HEAD", import.meta.url));
    if (!existsSync(f)) return "";
    const line = readFileSync(f, "utf8").trim();
    const ref = line.replace(/^ref:\s*/, "").trim();
    if (/^[0-9a-f]{40}$/i.test(ref)) return ref;
    if (!ref) return "";
    // Follow one ref file level (refs/heads/main etc.).
    const g = fileURLToPath(new URL(`../../../.git/${ref}`, import.meta.url));
    return readFileSync(g, "utf8").trim().split(/\s+/)[0] ?? "";
  } catch {
    return "";
  }
}

let cached: ServerBuildInfo | null = null;

/** Resolved once per process; the values are static per deployed checkout. */
export function serverBuildInfo(): ServerBuildInfo {
  if (!cached) {
    cached = {
      version: readRootPackageVersion(),
      commit: (readDeployedCommit() || readGitHead()).slice(0, 7),
    };
  }
  return cached;
}
