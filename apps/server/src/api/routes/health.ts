import type { FastifyInstance } from "fastify";
import type { AppContext } from "../../app-context.js";
import { parseAllowEntry, ApiCodes, ApiError } from "@nlo/shared";
import { serverBuildInfo } from "../../build-info.js";

export function registerHealthRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  base: string = "/api",
): void {
  // Liveness (no auth).
  app.get(`${base}/health`, async () => {
    const { version, commit } = serverBuildInfo();
    return {
      ok: true,
      service: "notebooklm-orchestrator",
      time: new Date().toISOString(),
      // Build/release identity: version from the root package.json, commit
      // from data/deployed-commit (set by deploy/deploy.sh after each
      // successful deploy). Lets operators confirm the live release.
      version,
      commit: commit || undefined,
    };
  });

  // Readiness: reports provider/proxy runtime state honestly.
  app.get(`${base}/health/ready`, async () => {
    const runtime = ctx.runtime.status();
    const providerConfig = await ctx.provider.validateConfiguration().catch(() => ({
      ok: false,
      issues: ["provider validation failed"],
    }));
    // M05 (AC #8): surface job-state distribution so operators can detect
    // jobs parked in NEEDS_ATTENTION (ambiguous external state — never
    // auto-retried, requiring manual reconciliation) without querying every
    // job individually. `needsAttention` is the explicit, greppable field.
    const byStatus = ctx.jobs.countByStatus();
    return {
      ok: true,
      ready: true,
      provider: {
        name: ctx.provider.name,
        configured: providerConfig.ok,
        issues: providerConfig.issues,
      },
      proxyRuntime: runtime,
      liveDisabled: !ctx.config.liveTestsEnabled,
      autoOps: ctx.autoOps.status(),
      jobs: {
        byStatus,
        needsAttention: byStatus["NEEDS_ATTENTION"] ?? 0,
      },
    };
  });

  // Provider account health probe (safe: no network in mock; gated in live).
  app.post<{ Body: { accountId: string } }>(`${base}/health/account`, async (req, reply) => {
    const { accountId } = req.body ?? {};
    if (!accountId) {
      return reply.code(400).send({
        error: { code: ApiCodes.validation, message: "accountId required" },
      });
    }
    const account = ctx.accounts.get(accountId);
    if (!account) {
      throw new ApiError(ApiCodes.notFound, "account not found", 404);
    }
    const credentialRef = account.authSecretRef ?? `session:${account.id}`;
    const status = await ctx.provider.getAccountStatus(account.id, credentialRef);
    return { accountId, ...status };
  });

  // SSRF-guarded destination reachability check. The destination is NOT
  // user-supplied here; it is resolved from the server allowlist by name.
  app.post<{ Body: { name: string } }>(`${base}/health/egress`, async (req, reply) => {
    const name = (req.body?.name ?? "").trim();
    const entry = ctx.config.healthAllowlist.find((raw) => {
      try {
        return parseAllowEntry(raw).host.toLowerCase() === name.toLowerCase();
      } catch {
        return false;
      }
    });
    if (!entry) {
      return reply.code(400).send({
        error: {
          code: ApiCodes.ssrfBlocked,
          message: "destination is not in the configured allowlist",
        },
      });
    }
    // In mock mode we do not perform a real outbound check.
    return {
      allowed: entry,
      performed: false,
      note: "real egress check is disabled until the live proxy runtime is approved",
    };
  });
}
