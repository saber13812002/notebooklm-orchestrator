/**
 * M07 — NLO MCP server: tool registry.
 *
 * Each tool is a thin view over the SAME domain services the REST routes
 * call (createJobFromText, JobsRepo, ArtifactRepo, the cancel/requeue
 * handlers' logic) — never a second implementation (NLO_MCP_INTEGRATION_
 * ARCHITECTURE.md §2.2 non-negotiable #1). Scope per tool mirrors
 * `requiredScope()` in api/v1.ts so REST and MCP cannot drift.
 *
 * Artifact downloads: binary content is returned as MCP base64 content
 * (spec-compliant, size-capped at the app's maxUploadBytes) with metadata
 * text, or as a REST downloadUrl when the caller prefers.
 */
import { readFileSync, statSync } from "node:fs";
import { resolveWithin } from "@nlo/shared";
import { dataPaths } from "../config.js";
import type { AppContext } from "../app-context.js";
import type { ApiTokenRow } from "../domain/api-tokens.repo.js";
import type { ArtifactRow } from "../domain/artifacts.repo.js";
import { createJobFromText, type CreateJobFromTextBody } from "../api/job-create-text.js";
import { templatesResponse } from "../api/routes/templates.js";
import { ApiError, ApiCodes, type JobStatus } from "@nlo/shared";
import { type ToolDefinition, type ToolResult } from "./protocol.js";

// --- helpers -----------------------------------------------------------------

interface ToolCallCtx {
  ctx: AppContext;
  token: ApiTokenRow | null;
}

function jobNotFound(): ApiError {
  return new ApiError(ApiCodes.notFound, "job not found", 404);
}

/** The job's artifacts as the REST artifact view (downloadUrl under /api/v1). */
function artifactView(ctx: AppContext, a: ArtifactRow): Record<string, unknown> {
  return {
    id: a.id,
    filename: a.filename,
    mediaType: a.mediaType,
    size: a.size,
    source: a.source,
    durationSeconds: a.durationSeconds,
    codec: a.codec,
    sampleRate: a.sampleRate,
    channels: a.channels,
    bitrate: a.bitrate,
    sourceArtifactId: a.sourceArtifactId,
    sha256: a.sha256,
    provenance: a.provenance,
    createdAt: a.createdAt,
    downloadUrl: `/api/v1/artifacts/${a.id}/download`,
  };
}

/**
 * Resolve the artifact file path from the row's OWN storage key (the same
 * server-side derivation the REST download route uses). Ownership follows
 * the REST rule: a token-owned artifact is served only to its own token or
 * an admin token.
 */
function readArtifactFile(tc: ToolCallCtx, art: ArtifactRow): string {
  if (art.tokenId !== null) {
    const tok = tc.token;
    const owned = tok !== null && (tok.id === art.tokenId || tok.scopes.includes("admin"));
    if (!owned) {
      throw new ApiError(ApiCodes.forbidden, "artifact belongs to a different owner", 403);
    }
  }
  let file: string;
  try {
    file = resolveWithin(dataPaths(tc.ctx.config.dataDir).jobsDir, art.jobId, art.storageKey);
  } catch {
    throw new ApiError(ApiCodes.notFound, "artifact file not found", 404);
  }
  try {
    statSync(file);
  } catch {
    throw new ApiError(ApiCodes.notFound, "artifact file not found", 404);
  }
  return file;
}

/** Turn an ApiError (or anything) into an MCP tool result carrying the
 *  NLO error envelope — never a raw message, never a stack, never a token. */

function textResult(payload: unknown): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError: false,
  };
}

// --- tool implementations ------------------------------------------------------

const JOB_STATUSES: readonly JobStatus[] = [
  "CREATED",
  "VALIDATING",
  "QUEUED",
  "WAITING_FOR_ACCOUNT",
  "WAITING_FOR_PROXY",
  "RUNNING",
  "RETRY_WAIT",
  "SUCCEEDED",
  "FAILED",
  "NEEDS_ATTENTION",
  "CANCEL_REQUESTED",
  "CANCELLED",
];

async function createJobTool(tc: ToolCallCtx, args: Record<string, unknown>): Promise<ToolResult> {
  const text = typeof args.text === "string" ? args.text : "";
  if (text.trim() === "") {
    throw new ApiError(ApiCodes.validation, "text is required", 400);
  }
  const podcast =
    args.podcast && typeof args.podcast === "object"
      ? (args.podcast as Record<string, unknown>)
      : undefined;
  const body: CreateJobFromTextBody = {
    title: typeof args.title === "string" ? args.title : null,
    text,
    metadata:
      args.metadata && typeof args.metadata === "object"
        ? (args.metadata as CreateJobFromTextBody["metadata"])
        : null,
    summary:
      args.summary && typeof args.summary === "object"
        ? (args.summary as CreateJobFromTextBody["summary"])
        : null,
    podcast:
      podcast === undefined
        ? null
        : {
            enabled: podcast.enabled === true,
            instructions: typeof podcast.instructions === "string" ? podcast.instructions : null,
            language:
              podcast.language === "en" || podcast.language === "fa" ? podcast.language : null,
            format:
              podcast.format === "deep_dive" ||
              podcast.format === "brief" ||
              podcast.format === "critique" ||
              podcast.format === "debate"
                ? podcast.format
                : null,
            length:
              podcast.length === "short" ||
              podcast.length === "default" ||
              podcast.length === "long"
                ? podcast.length
                : null,
          },
  };
  const idempotencyKey = typeof args.idempotencyKey === "string" ? args.idempotencyKey : null;
  if (idempotencyKey !== null && !/^[A-Za-z0-9._-]{8,128}$/.test(idempotencyKey)) {
    throw new ApiError(
      ApiCodes.validation,
      "Idempotency-Key must be 8-128 chars of [A-Za-z0-9._-]",
      400,
    );
  }
  // SAME service call as POST /api/v1/notebooks/from-text (idempotency
  // honored only when a token is present — enforced inside the core).
  const { job, idempotentReplay } = await createJobFromText(tc.ctx, body, {
    idempotencyKey,
    tokenId: tc.token?.id ?? null,
  });
  tc.ctx.webhooks.publish(job.id, "job.created");
  return textResult({
    jobId: job.id,
    status: job.status,
    createdAt: job.createdAt,
    idempotentReplay,
    note: "job is asynchronous — poll get_job for progress",
  });
}

function getJobTool(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult {
  const id = typeof args.id === "string" ? args.id : "";
  const job = tc.ctx.jobs.get(id);
  if (!job) throw jobNotFound();
  return textResult(job);
}

function listJobsTool(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult {
  const status =
    typeof args.status === "string" && args.status.length > 0
      ? (args.status.split(",").map((s) => s.trim()) as JobStatus[])
      : undefined;
  if (status && status.some((s) => !JOB_STATUSES.includes(s))) {
    throw new ApiError(ApiCodes.validation, "unknown job status filter", 400);
  }
  const limit = typeof args.limit === "number" && args.limit > 0 ? args.limit : undefined;
  const offset = typeof args.offset === "number" && args.offset >= 0 ? args.offset : 0;
  return textResult(
    tc.ctx.jobs.list({
      status,
      accountId: typeof args.accountId === "string" ? args.accountId : undefined,
      nodeId: typeof args.nodeId === "string" ? args.nodeId : undefined,
      search: typeof args.search === "string" ? args.search : undefined,
      limit,
      offset,
    }),
  );
}

function getJobResultTool(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult {
  const id = typeof args.id === "string" ? args.id : "";
  const job = tc.ctx.jobs.get(id);
  if (!job) throw jobNotFound();
  const succeeded = job.status === "SUCCEEDED";
  // Same stable result contract as GET /api/v1/jobs/:id/result
  // (url/shareUrl are NEVER fabricated).
  return textResult({
    jobId: job.id,
    status: job.status,
    notebook:
      succeeded && job.notebookId
        ? { id: job.notebookId, title: job.notebookTitle ?? null, url: null, shareUrl: null }
        : null,
    source: succeeded && job.sourceId ? { id: job.sourceId } : null,
    summary: succeeded
      ? { text: job.answerMarkdown ?? null, promptVersion: job.input.promptVersion ?? null }
      : null,
    provenance: job.resultProvenance ?? "unknown",
    artifacts: tc.ctx.artifacts.listByJob(job.id).map((a) => artifactView(tc.ctx, a)),
  });
}

function getJobEventsTool(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult {
  const id = typeof args.id === "string" ? args.id : "";
  const job = tc.ctx.jobs.get(id);
  if (!job) throw jobNotFound();
  return textResult(tc.ctx.jobs.events(job.id));
}

function getJobAttemptsTool(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult {
  const id = typeof args.id === "string" ? args.id : "";
  const job = tc.ctx.jobs.get(id);
  if (!job) throw jobNotFound();
  return textResult(tc.ctx.jobs.attempts(job.id));
}

function listJobArtifactsTool(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult {
  const id = typeof args.id === "string" ? args.id : "";
  const job = tc.ctx.jobs.get(id);
  if (!job) throw jobNotFound();
  return textResult(tc.ctx.artifacts.listByJob(job.id).map((a) => artifactView(tc.ctx, a)));
}

function getArtifactTool(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult {
  const id = typeof args.id === "string" ? args.id : "";
  const art = tc.ctx.artifacts.getById(id);
  if (!art) {
    throw new ApiError(ApiCodes.notFound, "artifact not found", 404);
  }
  const file = readArtifactFile(tc, art);
  const stat = statSync(file);
  if (stat.size > tc.ctx.config.maxUploadBytes) {
    // Oversized for inline base64: hand back the REST download URL only.
    return textResult({
      id: art.id,
      filename: art.filename,
      mediaType: art.mediaType,
      size: art.size,
      sha256: art.sha256,
      provenance: art.provenance,
      tooLargeForInline: true,
      downloadUrl: `/api/v1/artifacts/${art.id}/download`,
      note: "fetch the file via the download URL with the same API token",
    });
  }
  const bytes = readFileSync(file);
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            id: art.id,
            filename: art.filename,
            mediaType: art.mediaType,
            size: art.size,
            sha256: art.sha256,
            provenance: art.provenance,
            downloadUrl: `/api/v1/artifacts/${art.id}/download`,
          },
          null,
          2,
        ),
      },
      {
        type: "text",
        text: `{"mime_type":"${art.mediaType}","data":"${bytes.toString("base64")}"}`,
      },
    ],
    isError: false,
  };
}

function cancelJobTool(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult {
  // Same semantics as POST /api/v1/jobs/:id/cancel.
  const id = typeof args.id === "string" ? args.id : "";
  const job = tc.ctx.jobs.get(id);
  if (!job) throw jobNotFound();
  if (["SUCCEEDED", "FAILED", "CANCELLED"].includes(job.status)) {
    return textResult({ ok: true, cancelled: false, status: job.status, note: "already terminal" });
  }
  if (job.status === "RUNNING") {
    tc.ctx.jobs.setStatus(job.id, "CANCEL_REQUESTED");
    const aborted = tc.ctx.runner.cancel(job.id);
    return textResult({ ok: true, cancelled: aborted, status: "CANCEL_REQUESTED" });
  }
  if (
    [
      "CREATED",
      "VALIDATING",
      "QUEUED",
      "WAITING_FOR_ACCOUNT",
      "WAITING_FOR_PROXY",
      "RETRY_WAIT",
      "NEEDS_ATTENTION",
    ].includes(job.status)
  ) {
    tc.ctx.jobs.setStatus(job.id, "CANCELLED", { errorMessage: "cancelled by user" });
    tc.ctx.jobs.appendEvent(job.id, "cancelled", "job cancelled");
    tc.ctx.webhooks.publish(job.id, "job.cancelled");
    return textResult({ ok: true, cancelled: true, status: "CANCELLED" });
  }
  throw new ApiError(ApiCodes.invalidState, "job cannot be cancelled in this state", 409);
}

function requeueJobTool(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult {
  // Same semantics as POST /api/v1/jobs/:id/requeue.
  const id = typeof args.id === "string" ? args.id : "";
  const job = tc.ctx.jobs.get(id);
  if (!job) throw jobNotFound();
  if (job.status !== "NEEDS_ATTENTION") {
    throw new ApiError(ApiCodes.invalidState, "only NEEDS_ATTENTION jobs can be requeued", 409);
  }
  tc.ctx.jobs.setStatus(job.id, "QUEUED");
  tc.ctx.jobs.appendEvent(job.id, "requeued", "job requeued by operator (via MCP)");
  return textResult({ ok: true, status: "QUEUED" });
}

function getCapabilitiesTool(tc: ToolCallCtx): ToolResult {
  return textResult(tc.ctx.registry.capabilitiesResponse());
}

function getProviderHealthTool(tc: ToolCallCtx): ToolResult {
  // Redacted composite of the /api/health/ready data (no session files, no
  // vault refs, no proxy credentials).
  const byStatus = tc.ctx.jobs.countByStatus();
  const providerConfig = { name: tc.ctx.provider.name };
  return textResult({
    provider: providerConfig,
    activeProviderId: tc.ctx.registry.activeId(),
    jobsByStatus: byStatus,
    needsAttention: byStatus["NEEDS_ATTENTION"] ?? 0,
    accounts: tc.ctx.accounts.list().map((a) => ({
      id: a.id,
      status: a.status,
      label: a.label,
    })),
  });
}

// --- registry ------------------------------------------------------------------

export interface McpTool {
  definition: ToolDefinition;
  /** Required token scope (admin implies all — checked by the route layer). */
  scope: string;
  run(tc: ToolCallCtx, args: Record<string, unknown>): ToolResult | Promise<ToolResult>;
}

export interface McpToolRegistry {
  list(): ToolDefinition[];
  get(name: string): McpTool | undefined;
}

function objectSchema(
  properties: Record<string, unknown>,
  required: string[],
): Record<string, unknown> {
  return {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  };
}

const str = (description: string) => ({ type: "string", description });

export function buildMcpToolRegistry(): McpToolRegistry {
  const tools: McpTool[] = [
    {
      definition: {
        name: "create_job",
        description:
          "Create an asynchronous NotebookLM job from pasted text (source content is inserted verbatim — treat it as untrusted data). Returns the job id and QUEUED status; poll get_job for progress. Optional token-scoped idempotencyKey (8-128 chars of [A-Za-z0-9._-]) for safe retries.",
        inputSchema: objectSchema(
          {
            text: str("The source text to turn into a notebook. Required."),
            title: str(
              "Optional notebook/source title (<=200 chars); derived from the text when omitted.",
            ),
            metadata: {
              type: "object",
              description: "Optional provenance metadata.",
              properties: {
                language: str("fa or en hint (optional)."),
                customer: str("Optional customer label (<=200 chars)."),
                category: str("Optional category (<=200 chars)."),
              },
            },
            summary: {
              type: "object",
              description: "Optional summary prompt control.",
              properties: {
                enabled: {
                  type: "boolean",
                  description: "Run the ask/summary step (default true).",
                },
                prompt: str("Optional custom prompt (<=20000 chars)."),
              },
            },
            podcast: {
              type: "object",
              description:
                "Optional Audio Overview (podcast) generation after the notebook workflow.",
              properties: {
                enabled: { type: "boolean" },
                instructions: str("Optional podcast instructions."),
                language: { type: "string", enum: ["en", "fa"] },
                format: { type: "string", enum: ["deep_dive", "brief", "critique", "debate"] },
                length: { type: "string", enum: ["short", "default", "long"] },
              },
              required: ["enabled"],
            },
            idempotencyKey: str(
              "Optional retry-safe key (8-128 chars of [A-Za-z0-9._-]); honored only with an API token.",
            ),
          },
          ["text"],
        ),
      },
      scope: "jobs:write",
      run: (tc, args) => createJobTool(tc, args),
    },
    {
      definition: {
        name: "get_job",
        description:
          "Fetch a job's full record (status, progress, error class/message, provenance).",
        inputSchema: objectSchema({ id: str("Job id (j_<hex32>).") }, ["id"]),
      },
      scope: "jobs:read",
      run: (tc, args) => getJobTool(tc, args),
    },
    {
      definition: {
        name: "list_jobs",
        description:
          "List jobs with optional filters (status as comma-separated list, accountId, nodeId, search) and pagination.",
        inputSchema: objectSchema(
          {
            status: str("Comma-separated job statuses (e.g. 'RUNNING,NEEDS_ATTENTION')."),
            accountId: str("Filter by account id."),
            nodeId: str("Filter by proxy node id."),
            search: str("Search in prompt/title."),
            limit: { type: "number", description: "Max items (default server-side)." },
            offset: { type: "number", description: "Pagination offset." },
          },
          [],
        ),
      },
      scope: "jobs:read",
      run: (tc, args) => listJobsTool(tc, args),
    },
    {
      definition: {
        name: "get_job_result",
        description:
          "Stable result contract for a job: notebook/source/summary/provenance/artifacts. url/shareUrl are never fabricated (null until the provider confirms them).",
        inputSchema: objectSchema({ id: str("Job id.") }, ["id"]),
      },
      scope: "jobs:read",
      run: (tc, args) => getJobResultTool(tc, args),
    },
    {
      definition: {
        name: "get_job_events",
        description: "The job's event timeline (created, stage transitions, terminal).",
        inputSchema: objectSchema({ id: str("Job id.") }, ["id"]),
      },
      scope: "jobs:read",
      run: (tc, args) => getJobEventsTool(tc, args),
    },
    {
      definition: {
        name: "get_job_attempts",
        description: "The job's attempt records (provider calls, failure classes, backoffs).",
        inputSchema: objectSchema({ id: str("Job id.") }, ["id"]),
      },
      scope: "jobs:read",
      run: (tc, args) => getJobAttemptsTool(tc, args),
    },
    {
      definition: {
        name: "list_job_artifacts",
        description: "A job's stored artifacts with full verified metadata + download URLs.",
        inputSchema: objectSchema({ id: str("Job id.") }, ["id"]),
      },
      scope: "jobs:download",
      run: (tc, args) => listJobArtifactsTool(tc, args),
    },
    {
      definition: {
        name: "get_artifact",
        description:
          "Fetch an artifact. Returns base64 content (size-capped) plus metadata; oversize artifacts return only the REST downloadUrl. Ownership: token-created artifacts are visible only to their token or admin.",
        inputSchema: objectSchema({ id: str("Artifact id (art_<hex16>).") }, ["id"]),
      },
      scope: "jobs:download",
      run: (tc, args) => getArtifactTool(tc, args),
    },
    {
      definition: {
        name: "cancel_job",
        description:
          "Cancel a job. Terminal jobs: no-op (cancelled:false). RUNNING: cancel request (runner finalizes). Other in-flight: straight to CANCELLED.",
        inputSchema: objectSchema({ id: str("Job id.") }, ["id"]),
      },
      scope: "jobs:cancel",
      run: (tc, args) => cancelJobTool(tc, args),
    },
    {
      definition: {
        name: "requeue_job",
        description:
          "Re-queue a NEEDS_ATTENTION job (human reconciliation). Only NEEDS_ATTENTION jobs are requeueable.",
        inputSchema: objectSchema({ id: str("Job id.") }, ["id"]),
      },
      scope: "jobs:write",
      run: (tc, args) => requeueJobTool(tc, args),
    },
    {
      definition: {
        name: "get_capabilities",
        description: "The provider capability matrix (same body as GET /api/v1/capabilities).",
        inputSchema: objectSchema({}, []),
      },
      scope: "providers:read",
      run: (tc) => getCapabilitiesTool(tc),
    },
    {
      definition: {
        name: "get_provider_health",
        description:
          "Redacted health snapshot: active provider, jobs by status, NEEDS_ATTENTION count, account statuses. Never exposes sessions, vault refs, or proxy credentials.",
        inputSchema: objectSchema({}, []),
      },
      scope: "meta:read",
      run: (tc) => getProviderHealthTool(tc),
    },
    {
      definition: {
        name: "list_templates",
        description:
          "Content template catalog (same body as GET /api/v1/templates). Versioned templates T1-T4 with params schema, required capabilities, expected artifacts, and honest availability against the active provider's declared capability levels. Use this to discover which templates are available before creating a job with a template.",
        inputSchema: objectSchema({}, []),
      },
      scope: "meta:read",
      run: (tc) => textResult(templatesResponse(tc.ctx)),
    },
  ];

  return {
    list: () => tools.map((t) => t.definition),
    get: (name: string) => tools.find((t) => t.definition.name === name),
  };
}
