import { mkdirSync } from "node:fs";
import { deriveNotebookLmDescriptor, parseAllowEntry, type AllowEntry } from "@nlo/shared";
import { createInternalLlmClient, type InternalLlmClient } from "./internal-llm.js";
import { dataPaths, loadConfig, type AppConfig } from "./config.js";
import { Db } from "./db/db.js";
import { AccountsRepo } from "./domain/accounts.repo.js";
import { ApiTokensRepo } from "./domain/api-tokens.repo.js";
import { ArtifactRepo } from "./domain/artifacts.repo.js";
import { AuthSessionsRepo } from "./domain/auth-sessions.repo.js";
import { JobsRepo } from "./domain/jobs.repo.js";
import { JobLocks } from "./domain/jobs.lock.js";
import { ProxiesRepo } from "./domain/proxies.repo.js";
import { JobStagesRepo } from "./domain/stages.repo.js";
import { TemplatesRepo } from "./domain/templates.repo.js";
import { BundlesRepo } from "./domain/bundles.repo.js";
import { WebhookDeliveriesRepo, WebhookEndpointsRepo } from "./domain/webhooks.repo.js";
import { SecretVault } from "./secrets/vault.js";
import { WebhookDispatcher } from "./webhooks/dispatcher.js";
import { MockProvider } from "./providers/mock-provider.js";
import { PythonWorkerProvider } from "./providers/python-worker/python-worker-provider.js";
import type { NotebookLMProvider } from "./providers/types.js";
import { ProviderRegistry } from "./providers/registry.js";
import { MockProxyRuntime, createXrayProxyRuntime, type ProxyRuntime } from "./proxy/runtime.js";
import { MockProviderEgress } from "./proxy/egress.js";
import { ProxyManager } from "./proxy/proxy-manager.js";
import { EgressGateway } from "./proxy/gateway.js";
import { fetchThroughTunnel } from "./proxy/connect-proxy.js";
import { JobRunner } from "./queue/job-runner.js";
import { Queue } from "./queue/queue.js";
import { AutoOps } from "./queue/auto-ops.js";

/**
 * AppContext: composes all services from configuration.
 * A single instance per process; tests build their own with temp dirs.
 */
export interface AppContext {
  config: AppConfig;
  db: Db;
  vault: SecretVault;
  accounts: AccountsRepo;
  sessions: AuthSessionsRepo;
  proxies: ProxiesRepo;
  jobs: JobsRepo;
  apiTokens: ApiTokensRepo;
  artifacts: ArtifactRepo;
  stages: JobStagesRepo;
  /** M09 (B-P3-1): versioned content templates as data (ADR-002 decision 4). */
  templates: TemplatesRepo;
  /** Step 3a: bundle orchestration (RAG Green-Answer → NLO Bundle Pipeline). */
  bundles: BundlesRepo;
  provider: NotebookLMProvider;
  /** NLO-P4-1A: the provider registry (single source for /api/v1/capabilities). */
  registry: ProviderRegistry;
  runtime: ProxyRuntime;
  egress: MockProviderEgress;
  proxyManager: ProxyManager;
  /** NLO-P4-1B: egress gateway — the single acquisition point for provider egress. */
  gateway: EgressGateway;
  /** NLO-P4-1C: durable job execution locks (settle-once). */
  lock: JobLocks;
  runner: JobRunner;
  queue: Queue;
  /** NLO-O1: hourly auto-retry (FAILED jobs) + session keep-alive loops. */
  autoOps: AutoOps;
  /** NLO-P2 (webhooks): outbox delivery (endpoints, deliveries, dispatcher). */
  webhooks: WebhookServices;
  /** B-P3-3: internal LLM client for metadata enrichment (best-effort). */
  llm: InternalLlmClient;
  close(): Promise<void>;
}

/** NLO-P2 (webhooks): the webhook delivery surface exposed to routes/tests. */
export interface WebhookServices {
  endpoints: WebhookEndpointsRepo;
  deliveries: WebhookDeliveriesRepo;
  dispatcher: WebhookDispatcher;
  /** Enqueue deliveries for a job event. Never throws. */
  publish(jobId: string, eventType: string): number;
  /**
   * Step 5 (bridge): enqueue a custom payload to all enabled endpoints
   * matching the event type. Used for bundle.completed and other
   * non-job-scoped events. Never throws.
   */
  publishCustom(eventType: string, jobId: string | null, payload: unknown): number;
}

export function createAppContext(config: AppConfig = loadConfig()): AppContext {
  const paths = dataPaths(config.dataDir);
  for (const dir of [paths.jobsDir, paths.vaultDir, paths.tempDir]) {
    mkdirSync(dir, { recursive: true });
  }

  const db = Db.open(paths.dbFile);
  const vault = SecretVault.open(db, { keyHex: config.vaultKey, keyFile: paths.vaultKeyFile });
  const accounts = new AccountsRepo(db);
  const sessions = new AuthSessionsRepo(db);
  const proxies = new ProxiesRepo(db);
  const jobs = new JobsRepo(db);
  const apiTokens = new ApiTokensRepo(db);
  const artifacts = new ArtifactRepo(db);
  const stages = new JobStagesRepo(db);
  // M09 (B-P3-1): content templates are versioned data. Seed T1–T4 from the
  // in-code catalog on first boot (idempotent — never clobbers an edited row).
  const templates = new TemplatesRepo(db);
  const seeded = templates.seedFromCatalog();
  const bundles = new BundlesRepo(db);
  if (seeded > 0) {
    console.log(`[nlo] seeded ${seeded} content template row(s) into content_templates`);
  }

  // NLO-P2 (webhooks): outbox delivery. Secrets live in the vault; the
  // allowlist is fail-closed (loopback needs an explicit opt-in).
  const webhookAllowlist: AllowEntry[] = [];
  for (const raw of config.webhookAllowlist) {
    try {
      webhookAllowlist.push(parseAllowEntry(raw));
    } catch {
      console.warn(`[nlo:webhooks] ignoring invalid allowlist entry: ${raw}`);
    }
  }
  const webhookEndpoints = new WebhookEndpointsRepo(db);
  const webhookDeliveries = new WebhookDeliveriesRepo(db);
  const webhookDispatcher = new WebhookDispatcher({
    endpoints: webhookEndpoints,
    deliveries: webhookDeliveries,
    jobs,
    artifacts,
    vault,
    allowlist: webhookAllowlist,
    allowLoopback: config.webhookAllowLoopback,
    maxAttempts: config.webhookMaxAttempts,
    timeoutMs: config.webhookRequestTimeoutMs,
    log: (msg) => console.log(`[nlo:webhooks] ${msg}`),
  });
  const webhooks: WebhookServices = {
    endpoints: webhookEndpoints,
    deliveries: webhookDeliveries,
    dispatcher: webhookDispatcher,
    publish: (jobId, eventType) => webhookDispatcher.publish(jobId, eventType),
    // Step 5 (bridge): custom payload publishing (bundle.completed, etc.).
    publishCustom: (eventType, jobId, payload) => {
      let n = 0;
      for (const ep of webhookEndpoints.list()) {
        if (!ep.enabled) continue;
        if (ep.events.length > 0 && !ep.events.includes(eventType)) continue;
        webhookDeliveries.enqueue({ endpointId: ep.id, jobId, eventType, payload });
        n++;
      }
      return n;
    },
  };

  mkdirSync(paths.sessionsDir, { recursive: true, mode: 0o700 });
  mkdirSync(paths.vendorDir, { recursive: true });

  // Proxy runtime: mock by default; xray when the binary is present/approved.
  // The stub remains as a safe last resort (reports not_configured, fails
  // closed) — it is never a "working" runtime.
  const runtime: ProxyRuntime =
    config.proxyRuntime === "xray"
      ? createXrayProxyRuntime({ vendorDir: paths.vendorDir })
      : new MockProxyRuntime();

  // Egress: the mock egress wires the provider to the mock runtime scenario.
  const mockRuntime = runtime as MockProxyRuntime;
  const egress = new MockProviderEgress(
    async (tunnel, target) => {
      // Simulated upstream through the tunnel.
      void tunnel;
      return { status: 200, body: `mock upstream response for ${target}` };
    },
    (nodeId) => mockRuntime.scenario(nodeId),
  );

  const proxyManager = new ProxyManager(
    proxies,
    runtime,
    config.healthAllowlist,
    // REAL connectivity: every health-check fetch goes out through the node's
    // local tunnel (CONNECT + TLS via https-proxy-agent). There is no direct
    // path: if no tunnel handle is present the check fails closed.
    async (via, dest) => {
      if (!via) {
        return { ok: false, latencyMs: 0, error: "no tunnel available (fail-closed)" };
      }
      const r = await fetchThroughTunnel(via, dest);
      return {
        ok: r.ok,
        status: r.status,
        body: r.body,
        latencyMs: r.latencyMs,
        error: r.error,
      };
    },
    vault,
    { log: (msg) => console.log(`[nlo:proxy] ${msg}`) },
  );

  // NLO-P4-1B: the egress gateway is the single acquisition point for
  // provider egress routes: it wraps the proxy manager's selection and
  // hands out endpoint descriptors (loopback port + staged-health
  // evidence) — never raw tunnel handles. Fail-closed by default; direct
  // egress only when NLO_ALLOW_DIRECT_EGRESS is set AND no node exists.
  const gateway = new EgressGateway({
    proxyManager,
    proxies,
    runtime,
    allowDirect: config.allowDirectEgress,
    log: (msg) => console.log(`[nlo:egress] ${msg}`),
  });

  // Provider selection is EXPLICIT and observable: config.provider decides.
  // There is no silent fallback: "python-worker" must actually start.
  // The worker gets the egress gateway so auth ops (login/verify) route
  // through the same verified tunnels as jobs (fail-closed).
  const provider: NotebookLMProvider =
    config.provider === "python-worker"
      ? new PythonWorkerProvider({
          sessionDir: paths.sessionsDir,
          dataDir: config.dataDir,
          pythonBin: config.pythonBin,
          loginBrowser: config.loginBrowser,
          jobTimeoutMs: config.jobTimeoutMs,
          allowDirect: config.allowDirectEgress,
          egressGateway: gateway,
          log: (msg) => console.log(`[nlo:worker] ${msg}`),
        })
      : new MockProvider();

  // NLO-P4-1A: register the running provider in the registry. The descriptor
  // is derived from the live provider's honest capability matrix (levels are
  // copied verbatim — never inflated). The registry is the sole source for
  // GET /api/v1/capabilities.
  const registry = new ProviderRegistry().add(
    deriveNotebookLmDescriptor({
      name: provider.name,
      isMock: provider.name === "mock",
      capabilities: provider.capabilities(),
      inputCapabilities: provider.inputCapabilities(),
    }),
    true,
  );

  // NLO-P4-1C: durable job execution locks. One instance per process; the
  // boot sweep (below) clears the previous run's stale locks before this
  // instance starts claiming recovered jobs.
  const lock = new JobLocks(db);

  // The sessions gate applies to the REAL provider only: a verified
  // auth-session row is the sole evidence of a usable credential there.
  // The mock provider simulates accounts and has no session records, so
  // offline mock flows keep their historical behavior.
  const runner = new JobRunner({
    jobs,
    accounts,
    sessions: config.provider === "python-worker" ? sessions : undefined,
    proxies,
    provider,
    proxyManager,
    gateway,
    runtime,
    vault,
    egress,
    jobsDir: paths.jobsDir,
    log: (msg) => {
      // Structured-ish, redaction is applied at call sites.
      console.log(`[nlo] ${msg}`);
    },
    artifacts,
    stages,
    ffmpegBin: config.ffmpegBin || undefined,
    mp3TargetKbps: config.mp3TargetKbps,
    webhooks: { publish: (jobId, ev) => webhooks.publish(jobId, ev) },
    // Step 5 (bridge): bundle completion detection.
    bundles,
    bundleWebhookPublish: (ev, jobId, payload) => {
      webhooks.publishCustom(ev, jobId, payload);
    },
    // NLO-P4-1C: settle-once locks. The boot sweep below clears the previous
    // run's locks, so this instance can claim recovered jobs.
    locks: lock,
  });

  const queue = new Queue(runner, 500, (msg) => console.log(`[nlo:queue] ${msg}`));

  // M05 (risk B): clear only EXPIRED job locks left by a previous (crashed)
  // run, BEFORE re-queuing in-flight jobs. A dead instance's lock is
  // expired by the time the new process boots, so it is cleared and the
  // recovered job is re-acquirable (F-C4) — but a lock still held by a
  // LIVE, concurrent instance is preserved, so boot never deletes a valid
  // lock (settle-once holds across instances).
  const cleared = lock.resetExpired();
  if (cleared > 0) {
    console.log(`[nlo] cleared ${cleared} expired job lock(s) from a previous run`);
  }

  // On boot, recover in-flight jobs from a previous run.
  const recovered = jobs.recoverInFlight();
  if (recovered.length > 0) {
    console.log(`[nlo] recovered ${recovered.length} in-flight job(s) to QUEUED`);
  }
  // M05 (checkpoint): settle any pipeline stage left `in_progress` by the
  // crashed run. A yield/restart leaves the open stage as the resume
  // checkpoint; without this, the row would remain in_progress forever and
  // the recovery surface (and any stage audit) would show a phantom
  // in-flight stage. recoverOpen() marks it failed ("interrupted by
  // restart") while PRESERVING the external operation id, so a resumed
  // attempt reconciles the external op instead of blindly re-submitting.
  let settledStages = 0;
  for (const id of recovered) {
    settledStages += stages.recoverOpen(id);
  }
  if (settledStages > 0) {
    console.log(`[nlo] settled ${settledStages} open stage checkpoint(s) from a previous run`);
  }

  queue.start();

  // NLO-O1: hourly auto-retry of FAILED jobs + hourly session re-verification
  // (both opt-in via env; no-ops when disabled).
  const autoOps = new AutoOps({
    config,
    accounts,
    sessions,
    jobs,
    provider,
    log: (msg) => console.log(msg),
  });
  autoOps.start();

  const llm = createInternalLlmClient(config);

  return {
    config,
    db,
    vault,
    accounts,
    sessions,
    proxies,
    jobs,
    apiTokens,
    artifacts,
    stages,
    templates,
    bundles,
    provider,
    registry,
    runtime,
    egress,
    proxyManager,
    gateway,
    lock,
    runner,
    queue,
    autoOps,
    webhooks,
    llm,
    close: async () => {
      await autoOps.stop();
      await webhookDispatcher.stop();
      await queue.stop();
      (provider as { dispose?: () => void }).dispose?.();
      await (runtime as { close?: () => Promise<void> }).close?.();
      db.close();
    },
  };
}
