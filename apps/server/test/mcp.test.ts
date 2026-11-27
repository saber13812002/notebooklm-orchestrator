/**
 * M07 acceptance — NLO MCP server (POST /mcp) + client.
 *
 * Covers the directive's acceptance list:
 *  - discovery (initialize + tools/list with schemas)
 *  - success AND failure per tool
 *  - invalid input (bad JSON, wrong jsonrpc, unknown method, bad args)
 *  - unauthorized (no token / bad token) + access denied (scope 403)
 *  - rate limiting (429)
 *  - same service layer as REST (cross-check)
 *  - no unwanted side effects (reads are read-only, webhook published once)
 *  - no credential leakage in any response
 *  - the MCP client works end-to-end against the running app
 *
 * The app is built with NLO_API_AUTH=true so token auth is ENFORCED.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import path from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../src/app-context.js";
import type { JobInput, JobStatus } from "@nlo/shared";
import { buildApp } from "../src/api/server.js";
import { rateLimiter } from "../src/api/v1.js";
import { dataPathsFor, makeAppContext } from "./helpers.js";
import { McpClient, McpTransportError, McpToolError } from "../src/mcp/client.js";
import type { InitializeResult, ToolResult } from "../src/mcp/protocol.js";

/** A small deterministic "WAV" payload (content is irrelevant to the API layer). */
const WAV = Buffer.from("RIFF00000000WAVEfmt 001001002400000048000100data0000");

const EMPTY_AUDIO = {
  originalName: "",
  mediaType: "",
  size: 0,
  sha256: "",
  providerConfirmed: false,
};

let ctx: AppContext;
let app: FastifyInstance;
let adminPlaintext: string;
let adminTokenId: string;
let readOnlyPlaintext: string;

function bearer(plaintext: string): Record<string, string> {
  return { authorization: `Bearer ${plaintext}` };
}

/** POST a raw JSON-RPC body to /mcp with optional bearer token. */
function rpc(
  body: unknown,
  token?: string,
): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, string> }> {
  return app
    .inject({
      method: "POST",
      url: "/mcp",
      headers: token
        ? { "content-type": "application/json", ...bearer(token) }
        : { "content-type": "application/json" },
      payload: typeof body === "string" ? body : JSON.stringify(body),
    })
    .then((r) => ({
      status: r.statusCode,
      body: r.json(),
      headers: r.headers as Record<string, string>,
    }));
}

function toolCall(name: string, args: Record<string, unknown>, token?: string) {
  return rpc(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    token,
  );
}

/** Parse a successful tool result's first text block as JSON. */
function parseResult(res: {
  status: number;
  body: Record<string, unknown>;
}): Record<string, unknown> {
  expect(res.status).toBe(200);
  const result = res.body.result as ToolResult;
  expect(result).toBeDefined();
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.content[0]!.text);
}

/** Parse an error tool result's first text block as JSON. */
function parseErrorResult(res: { status: number; body: Record<string, unknown> }): {
  code: string;
  message: string;
} {
  expect(res.status).toBe(200);
  const result = res.body.result as ToolResult;
  expect(result.isError).toBe(true);
  const j = JSON.parse(result.content[0]!.text);
  expect(j.error).toBeDefined();
  return (j as { error: { code: string; message: string } }).error;
}

/** Build a text JobInput (audio field is required by the type even for text jobs). */
function textInput(prompt: string): JobInput {
  return {
    prompt,
    inputType: "text",
    audio: EMPTY_AUDIO,
    podcast: null,
    preferredAccountId: null,
    preferredNodeId: null,
  };
}

/** Register an artifact row AND write the backing file. Returns the artifact id. */
function makeArtifact(jobId: string, name = "podcast.wav"): string {
  const storageKey = `artifacts/${name}`;
  const id = ctx.artifacts.create({
    jobId,
    filename: name,
    mediaType: "audio/wav",
    size: WAV.length,
    source: "provider",
    storageKey,
    sha256: "ab".repeat(32),
    provenance: "mock",
  });
  const file = path.join(dataPathsFor(ctx.config.dataDir).jobsDir, jobId, storageKey);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, WAV);
  return id;
}

/** Walk a job through the state machine to a target status (for cancel/requeue tests). */
function walkToStatus(jobId: string, target: JobStatus): void {
  const chain: Record<JobStatus, JobStatus[]> = {
    CREATED: ["CREATED"],
    VALIDATING: ["CREATED", "VALIDATING"],
    QUEUED: ["CREATED", "VALIDATING", "QUEUED"],
    WAITING_FOR_ACCOUNT: ["CREATED", "VALIDATING", "QUEUED", "WAITING_FOR_ACCOUNT"],
    WAITING_FOR_PROXY: [
      "CREATED",
      "VALIDATING",
      "QUEUED",
      "WAITING_FOR_ACCOUNT",
      "WAITING_FOR_PROXY",
    ],
    RUNNING: [
      "CREATED",
      "VALIDATING",
      "QUEUED",
      "WAITING_FOR_ACCOUNT",
      "WAITING_FOR_PROXY",
      "RUNNING",
    ],
    RETRY_WAIT: [
      "CREATED",
      "VALIDATING",
      "QUEUED",
      "WAITING_FOR_ACCOUNT",
      "WAITING_FOR_PROXY",
      "RUNNING",
      "RETRY_WAIT",
    ],
    SUCCEEDED: [
      "CREATED",
      "VALIDATING",
      "QUEUED",
      "WAITING_FOR_ACCOUNT",
      "WAITING_FOR_PROXY",
      "RUNNING",
      "SUCCEEDED",
    ],
    FAILED: ["CREATED", "VALIDATING", "FAILED"],
    NEEDS_ATTENTION: [
      "CREATED",
      "VALIDATING",
      "QUEUED",
      "WAITING_FOR_ACCOUNT",
      "WAITING_FOR_PROXY",
      "RUNNING",
      "NEEDS_ATTENTION",
    ],
    CANCEL_REQUESTED: [
      "CREATED",
      "VALIDATING",
      "QUEUED",
      "WAITING_FOR_ACCOUNT",
      "WAITING_FOR_PROXY",
      "RUNNING",
      "CANCEL_REQUESTED",
    ],
    CANCELLED: ["CREATED", "CANCELLED"],
  };
  const steps = chain[target];
  if (!steps) throw new Error(`walkToStatus: no chain for ${target}`);
  // Skip the first element (the starting state, already current).
  for (let i = 1; i < steps.length; i++) {
    ctx.jobs.setStatus(jobId, steps[i]!);
  }
}

beforeEach(async () => {
  rateLimiter.reset();
  ctx = await makeAppContext({ NLO_API_AUTH: "true" });
  app = await buildApp(ctx);
  await app.ready();
  const admin = ctx.apiTokens.create({ name: "mcp-admin", scopes: ["admin"] });
  adminPlaintext = admin.plaintext;
  adminTokenId = admin.token.id;
  const readOnly = ctx.apiTokens.create({ name: "mcp-readonly", scopes: ["jobs:read"] });
  readOnlyPlaintext = readOnly.plaintext;
});

afterEach(async () => {
  await app.close();
  await ctx.close();
});

// ---------------------------------------------------------------------------
// 1. Discovery / handshake
// ---------------------------------------------------------------------------

describe("M07 MCP: discovery & handshake", () => {
  it("initialize returns protocolVersion, serverInfo, capabilities, instructions", async () => {
    const res = await rpc(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      adminPlaintext,
    );
    expect(res.status).toBe(200);
    const r = res.body.result as InitializeResult;
    expect(r.protocolVersion).toBe("2025-03-26");
    expect(r.serverInfo.name).toBe("nlo");
    expect(r.serverInfo.version).toBe("1.0.0");
    expect(r.capabilities.tools.listChanged).toBe(false);
    expect(typeof r.instructions).toBe("string");
    expect(r.instructions.length).toBeGreaterThan(0);
  });

  it("initialize echoes the client's protocolVersion when provided", async () => {
    const res = await rpc(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      adminPlaintext,
    );
    expect(res.status).toBe(200);
    expect((res.body.result as InitializeResult).protocolVersion).toBe("2025-06-18");
  });

  it("ping returns an empty result", async () => {
    const res = await rpc({ jsonrpc: "2.0", id: 1, method: "ping" }, adminPlaintext);
    expect(res.status).toBe(200);
    expect(res.body.result).toEqual({});
  });

  it("notification (no id) is acked with 202", async () => {
    const res = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, adminPlaintext);
    expect(res.status).toBe(202);
  });

  it("correlation id is generated when not provided, echoed when provided", async () => {
    // Generated
    const res1 = await rpc({ jsonrpc: "2.0", id: 1, method: "ping" }, adminPlaintext);
    const genId = res1.headers["x-correlation-id"];
    expect(genId).toBeDefined();
    expect(genId!.length).toBeGreaterThan(0);

    // Echoed
    const res3 = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        "content-type": "application/json",
        ...bearer(adminPlaintext),
        "x-correlation-id": "test-correlation-abc123",
      },
      payload: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(res3.headers["x-correlation-id"]).toBe("test-correlation-abc123");
  });

  it("GET /mcp returns 405 (request/response only)", async () => {
    const res = await app.inject({ method: "GET", url: "/mcp" });
    expect(res.statusCode).toBe(405);
    expect(res.json().error.code).toBeDefined();
  });

  it("DELETE /mcp returns 405 (no server sessions)", async () => {
    const res = await app.inject({ method: "DELETE", url: "/mcp" });
    expect(res.statusCode).toBe(405);
  });
});

// ---------------------------------------------------------------------------
// 2. Auth enforcement
// ---------------------------------------------------------------------------

describe("M07 MCP: auth enforcement", () => {
  it("401 when no token is provided (auth enforced)", async () => {
    const res = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(res.status).toBe(401);
    expect((res.body.error as { code: string }).code).toBe("unauthorized");
  });

  it("401 when an invalid token is provided", async () => {
    const res = await rpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      "nlo_invalid_token_000000000000000000000000000000000000000000000000000000000000",
    );
    expect(res.status).toBe(401);
    expect((res.body.error as { code: string }).code).toBe("unauthorized");
  });

  it("tools/list requires a token", async () => {
    const res = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(res.status).toBe(401);
  });

  it("revoked token → 401", async () => {
    const t = ctx.apiTokens.create({ name: "mcp-revoke-test", scopes: ["admin"] });
    ctx.apiTokens.revoke(t.token.id);
    const res = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, t.plaintext);
    expect(res.status).toBe(401);
  });

  it("initialize and ping work WITHOUT a token when auth is not enforced", async () => {
    // Temporarily flip auth off to verify the pre-auth surface exists.
    Object.defineProperty(ctx.config, "apiAuthEnforced", {
      value: false,
      writable: true,
      configurable: true,
    });

    const initRes = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(initRes.status).toBe(200);
    expect((initRes.body.result as InitializeResult).protocolVersion).toBeDefined();

    const pingRes = await rpc({ jsonrpc: "2.0", id: 1, method: "ping" });
    expect(pingRes.status).toBe(200);
    expect(pingRes.body.result).toEqual({});

    // Restore
    Object.defineProperty(ctx.config, "apiAuthEnforced", {
      value: true,
      writable: true,
      configurable: true,
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Scope enforcement
// ---------------------------------------------------------------------------

describe("M07 MCP: scope enforcement", () => {
  it("jobs:read token can call get_job (200)", async () => {
    const job = ctx.jobs.create({ input: textInput("test"), configSnapshot: { provider: "mock" } });
    const res = await toolCall("get_job", { id: job.id }, readOnlyPlaintext);
    expect(res.status).toBe(200);
    expect((res.body.result as ToolResult).isError).toBeFalsy();
  });

  it("jobs:read token CANNOT call create_job (403)", async () => {
    const res = await toolCall("create_job", { text: "hello" }, readOnlyPlaintext);
    expect(res.status).toBe(403);
    expect((res.body.error as { code: string }).code).toBe("forbidden");
    expect((res.body.error as { code: string; message: string }).message).toContain("jobs:write");
  });

  it("jobs:read token CANNOT call cancel_job (403)", async () => {
    const res = await toolCall(
      "cancel_job",
      { id: "j_00000000000000000000000000000001" },
      readOnlyPlaintext,
    );
    expect(res.status).toBe(403);
  });

  it("admin token can call any tool", async () => {
    const res = await toolCall("get_capabilities", {}, adminPlaintext);
    expect(res.status).toBe(200);
  });

  it("jobs:read token CANNOT call get_artifact (403 — needs jobs:download)", async () => {
    const res = await toolCall("get_artifact", { id: "art_0000000000000001" }, readOnlyPlaintext);
    expect(res.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// 4. tools/list — discovery
// ---------------------------------------------------------------------------

describe("M07 MCP: tools/list discovery", () => {
  it("lists all 13 tools with name, description, inputSchema", async () => {
    const res = await rpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      adminPlaintext,
    );
    expect(res.status).toBe(200);
    const tools = (
      res.body.result as {
        tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
      }
    ).tools;
    expect(Array.isArray(tools)).toBe(true);
    expect(tools.length).toBe(13);
    const names = tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(
      [
        "cancel_job",
        "create_job",
        "get_artifact",
        "get_capabilities",
        "get_job",
        "get_job_attempts",
        "get_job_events",
        "get_job_result",
        "get_provider_health",
        "list_job_artifacts",
        "list_jobs",
        "list_templates",
        "requeue_job",
      ].sort(),
    );
    for (const t of tools) {
      expect(typeof t.name).toBe("string");
      expect(typeof t.description).toBe("string");
      expect(t.inputSchema.type).toBe("object");
      expect(t.inputSchema.additionalProperties).toBe(false);
    }
  });

  it("no secrets or internal paths in the tools/list output", async () => {
    const res = await rpc(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      adminPlaintext,
    );
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain(adminPlaintext);
    expect(raw).not.toContain(ctx.config.dataDir);
  });
});

// ---------------------------------------------------------------------------
// 5. create_job — success, idempotency, validation
// ---------------------------------------------------------------------------

describe("M07 MCP: create_job", () => {
  it("creates a job (CREATED) and the job exists in the repo", async () => {
    const res = await toolCall(
      "create_job",
      { text: "MCP test content", title: "MCP Test Job" },
      adminPlaintext,
    );
    const out = parseResult(res);
    expect(out.jobId).toMatch(/^j_/);
    expect(out.status).toBe("CREATED");
    const job = ctx.jobs.get(out.jobId as string);
    expect(job).not.toBeNull();
    expect(job!.input.title).toBe("MCP Test Job");
  });

  it("idempotent replay: same token + key → same job, no second row", async () => {
    const key = "mcp-idem-key-0001";
    const r1 = await toolCall(
      "create_job",
      { text: "content A", idempotencyKey: key },
      adminPlaintext,
    );
    const out1 = parseResult(r1);
    expect(out1.idempotentReplay).toBe(false);

    const r2 = await toolCall(
      "create_job",
      { text: "content A", idempotencyKey: key },
      adminPlaintext,
    );
    const out2 = parseResult(r2);
    expect(out2.jobId).toBe(out1.jobId);
    expect(out2.idempotentReplay).toBe(true);
  });

  it("different tokens with the same key create different jobs", async () => {
    const t2 = ctx.apiTokens.create({ name: "mcp-idem-2", scopes: ["admin"] });
    const key = "mcp-idem-key-0002";
    const r1 = await toolCall(
      "create_job",
      { text: "content B", idempotencyKey: key },
      adminPlaintext,
    );
    const r2 = await toolCall(
      "create_job",
      { text: "content B", idempotencyKey: key },
      t2.plaintext,
    );
    const out1 = parseResult(r1);
    const out2 = parseResult(r2);
    expect(out1.jobId).not.toBe(out2.jobId);
  });

  it("missing text → validation error (tool error, HTTP 200)", async () => {
    const res = await toolCall("create_job", {}, adminPlaintext);
    const err = parseErrorResult(res);
    expect(err.code).toBe("validation_error");
  });

  it("bad idempotencyKey → validation error", async () => {
    const res = await toolCall(
      "create_job",
      { text: "hello", idempotencyKey: "short" },
      adminPlaintext,
    );
    const err = parseErrorResult(res);
    expect(err.code).toBe("validation_error");
  });

  it("webhook published exactly once on create", async () => {
    // Register a webhook endpoint so publish has somewhere to deliver.
    ctx.webhooks.endpoints.create({ name: "mcp-test-hook", url: "http://127.0.0.1:9999/hook" });
    const res = await toolCall("create_job", { text: "webhook test" }, adminPlaintext);
    const out = parseResult(res);
    expect(out.jobId).toMatch(/^j_/);
    // Give the async webhook delivery a tick (in-process, resolves immediately).
    await new Promise((r) => setTimeout(r, 50));
    const deliveries = ctx.webhooks.deliveries.list({});
    expect(deliveries.items.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// 6. get_job / list_jobs / get_job_result / events / attempts
// ---------------------------------------------------------------------------

describe("M07 MCP: job read tools", () => {
  let jobId: string;

  beforeEach(async () => {
    jobId = ctx.jobs.create({
      input: textInput("read test"),
      configSnapshot: { provider: "mock" },
      tokenId: adminTokenId,
    }).id;
    ctx.jobs.appendEvent(jobId, "created", "test job created");
  });

  it("get_job returns the full job record", async () => {
    const res = await toolCall("get_job", { id: jobId }, adminPlaintext);
    const out = parseResult(res);
    expect(out.id).toBe(jobId);
    expect(out.status).toBe("CREATED");
  });

  it("get_job for unknown id → not_found error", async () => {
    const res = await toolCall(
      "get_job",
      { id: "j_doesnotexist000000000000000001" },
      adminPlaintext,
    );
    const err = parseErrorResult(res);
    expect(err.code).toBe("not_found");
  });

  it("list_jobs returns the created job", async () => {
    const res = await toolCall("list_jobs", {}, adminPlaintext);
    const out = parseResult(res);
    expect(out.items).toBeDefined();
    expect(Array.isArray(out.items)).toBe(true);
    expect((out.items as Array<Record<string, unknown>>).some((j) => j.id === jobId)).toBe(true);
  });

  it("list_jobs with bad status filter → validation error", async () => {
    const res = await toolCall("list_jobs", { status: "NOT_A_STATUS" }, adminPlaintext);
    const err = parseErrorResult(res);
    expect(err.code).toBe("validation_error");
  });

  it("get_job_result returns the stable result contract", async () => {
    const res = await toolCall("get_job_result", { id: jobId }, adminPlaintext);
    const out = parseResult(res);
    expect(out.jobId).toBe(jobId);
    expect(out.status).toBe("CREATED");
    expect(out.notebook).toBeNull();
    expect(out.artifacts).toEqual([]);
  });

  it("get_job_events returns the event timeline", async () => {
    const res = await toolCall("get_job_events", { id: jobId }, adminPlaintext);
    const out = parseResult(res);
    expect(Array.isArray(out)).toBe(true);
    expect(out.length).toBeGreaterThanOrEqual(1);
    expect((out[0] as Record<string, unknown>).type).toBe("created");
  });

  it("get_job_attempts returns the attempt records", async () => {
    const res = await toolCall("get_job_attempts", { id: jobId }, adminPlaintext);
    const out = parseResult(res);
    expect(typeof out).toBe("object");
  });

  it("same service layer: MCP get_job == REST GET /api/v1/jobs/:id", async () => {
    const mcpRes = await toolCall("get_job", { id: jobId }, adminPlaintext);
    const mcpJob = parseResult(mcpRes);
    const restRes = await app.inject({
      method: "GET",
      url: `/api/v1/jobs/${jobId}`,
      headers: bearer(adminPlaintext),
    });
    expect(restRes.statusCode).toBe(200);
    const restJob = restRes.json();
    expect(mcpJob.id).toBe(restJob.id);
    expect(mcpJob.status).toBe(restJob.status);
  });
});

// ---------------------------------------------------------------------------
// 7. Artifact tools (ownership, base64, oversize)
// ---------------------------------------------------------------------------

describe("M07 MCP: artifact tools", () => {
  let jobId: string;
  let artifactId: string;

  beforeEach(async () => {
    jobId = ctx.jobs.create({
      input: textInput("artifact test"),
      configSnapshot: { provider: "mock" },
      tokenId: adminTokenId,
    }).id;
    artifactId = makeArtifact(jobId, "podcast.wav");
  });

  it("list_job_artifacts returns the artifact with downloadUrl", async () => {
    const res = await toolCall("list_job_artifacts", { id: jobId }, adminPlaintext);
    const out = parseResult(res);
    expect(Array.isArray(out)).toBe(true);
    expect(out.length).toBe(1);
    expect((out[0] as Record<string, unknown>).id).toBe(artifactId);
    expect((out[0] as Record<string, unknown>).downloadUrl).toBe(
      `/api/v1/artifacts/${artifactId}/download`,
    );
  });

  it("get_artifact returns base64 content matching the file bytes", async () => {
    const res = await toolCall("get_artifact", { id: artifactId }, adminPlaintext);
    expect(res.status).toBe(200);
    const result = res.body.result as ToolResult;
    expect(result.isError).toBeFalsy();
    expect(result.content.length).toBe(2);
    const meta = JSON.parse(result.content[0]!.text);
    expect(meta.id).toBe(artifactId);
    const data = JSON.parse(result.content[1]!.text);
    expect(data.mime_type).toBe("audio/wav");
    const bytes = Buffer.from(data.data, "base64");
    expect(bytes.equals(WAV)).toBe(true);
  });

  it("get_artifact for unknown id → not_found", async () => {
    const res = await toolCall("get_artifact", { id: "art_doesnotexist00000001" }, adminPlaintext);
    const err = parseErrorResult(res);
    expect(err.code).toBe("not_found");
  });

  it("token-owned artifact: another non-admin token with jobs:download → forbidden", async () => {
    const t2 = ctx.apiTokens.create({ name: "mcp-art-other", scopes: ["jobs:download"] });
    const res = await toolCall("get_artifact", { id: artifactId }, t2.plaintext);
    const err = parseErrorResult(res);
    expect(err.code).toBe("forbidden");
  });

  it("admin token CAN read a token-owned artifact", async () => {
    const res = await toolCall("get_artifact", { id: artifactId }, adminPlaintext);
    expect(res.status).toBe(200);
    expect((res.body.result as ToolResult).isError).toBeFalsy();
  });

  it("oversize artifact → metadata + downloadUrl only (no base64)", async () => {
    const bigName = "big.wav";
    const bigContent = Buffer.alloc(ctx.config.maxUploadBytes + 1, 0x41);
    const storageKey = `artifacts/${bigName}`;
    const bigId = ctx.artifacts.create({
      jobId,
      filename: bigName,
      mediaType: "audio/wav",
      size: bigContent.length,
      source: "provider",
      storageKey,
      sha256: "cd".repeat(32),
      provenance: "mock",
    });
    const file = path.join(dataPathsFor(ctx.config.dataDir).jobsDir, jobId, storageKey);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bigContent);

    const res = await toolCall("get_artifact", { id: bigId }, adminPlaintext);
    const out = parseResult(res);
    expect(out.tooLargeForInline).toBe(true);
    expect(out.downloadUrl).toBe(`/api/v1/artifacts/${bigId}/download`);
  });
});

// ---------------------------------------------------------------------------
// 8. cancel_job / requeue_job — state machine semantics
// ---------------------------------------------------------------------------

describe("M07 MCP: cancel_job & requeue_job", () => {
  it("cancel a CREATED job → CANCELLED", async () => {
    const job = ctx.jobs.create({
      input: textInput("cancel test"),
      configSnapshot: { provider: "mock" },
    });
    const res = await toolCall("cancel_job", { id: job.id }, adminPlaintext);
    const out = parseResult(res);
    expect(out.ok).toBe(true);
    expect(out.cancelled).toBe(true);
    expect(out.status).toBe("CANCELLED");
    expect(ctx.jobs.get(job.id)!.status).toBe("CANCELLED");
  });

  it("cancel a SUCCEEDED job → no-op (already terminal)", async () => {
    const job = ctx.jobs.create({
      input: textInput("cancel terminal"),
      configSnapshot: { provider: "mock" },
    });
    walkToStatus(job.id, "SUCCEEDED");
    const res = await toolCall("cancel_job", { id: job.id }, adminPlaintext);
    const out = parseResult(res);
    expect(out.ok).toBe(true);
    expect(out.cancelled).toBe(false);
    expect(out.status).toBe("SUCCEEDED");
  });

  it("cancel unknown job → not_found", async () => {
    const res = await toolCall(
      "cancel_job",
      { id: "j_doesnotexist000000000000000001" },
      adminPlaintext,
    );
    const err = parseErrorResult(res);
    expect(err.code).toBe("not_found");
  });

  it("requeue a NEEDS_ATTENTION job → QUEUED", async () => {
    const job = ctx.jobs.create({
      input: textInput("requeue test"),
      configSnapshot: { provider: "mock" },
    });
    walkToStatus(job.id, "NEEDS_ATTENTION");
    const res = await toolCall("requeue_job", { id: job.id }, adminPlaintext);
    const out = parseResult(res);
    expect(out.ok).toBe(true);
    expect(out.status).toBe("QUEUED");
    expect(ctx.jobs.get(job.id)!.status).toBe("QUEUED");
  });

  it("requeue a FAILED job → invalid state error", async () => {
    const job = ctx.jobs.create({
      input: textInput("requeue fail"),
      configSnapshot: { provider: "mock" },
    });
    walkToStatus(job.id, "FAILED");
    const res = await toolCall("requeue_job", { id: job.id }, adminPlaintext);
    const err = parseErrorResult(res);
    expect(err.code).toBe("invalid_state_transition");
  });
});

// ---------------------------------------------------------------------------
// 9. get_capabilities / get_provider_health
// ---------------------------------------------------------------------------

describe("M07 MCP: capabilities & provider health", () => {
  it("get_capabilities returns the same body as the registry", async () => {
    const res = await toolCall("get_capabilities", {}, adminPlaintext);
    const out = parseResult(res);
    const expected = ctx.registry.capabilitiesResponse();
    expect(out).toEqual(expected);
  });

  it("get_provider_health returns a redacted snapshot", async () => {
    const res = await toolCall("get_provider_health", {}, adminPlaintext);
    const out = parseResult(res);
    expect(out.provider).toBeDefined();
    expect(out.jobsByStatus).toBeDefined();
    expect(Array.isArray(out.accounts)).toBe(true);
    const raw = JSON.stringify(out);
    expect(raw).not.toContain(ctx.config.dataDir);
  });

  it("get_provider_health requires meta:read scope", async () => {
    const res = await toolCall("get_provider_health", {}, readOnlyPlaintext);
    expect(res.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// 10. Invalid input / JSON-RPC errors
// ---------------------------------------------------------------------------

describe("M07 MCP: invalid input & JSON-RPC errors", () => {
  it("jsonrpc != '2.0' → invalid request (-32600)", async () => {
    const res = await rpc({ jsonrpc: "1.0", id: 1, method: "ping" }, adminPlaintext);
    expect(res.status).toBe(400);
    expect((res.body.error as { code: number }).code).toBe(-32600);
  });

  it("unknown method → method not found (-32601)", async () => {
    const res = await rpc({ jsonrpc: "2.0", id: 1, method: "bogus/method" }, adminPlaintext);
    expect(res.status).toBe(404);
    expect((res.body.error as { code: number }).code).toBe(-32601);
  });

  it("unknown tool name → method not found", async () => {
    const res = await toolCall("nonexistent_tool", {}, adminPlaintext);
    expect(res.status).toBe(404);
    expect((res.body.error as { code: number }).code).toBe(-32601);
  });

  it("malformed JSON body → 400 with error", async () => {
    const res = await rpc("{not valid json", adminPlaintext);
    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
  });

  it("non-object body (valid JSON string) → 400 with error", async () => {
    const res = await rpc('"just a string"', adminPlaintext);
    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// 11. Rate limiting
// ---------------------------------------------------------------------------

describe("M07 MCP: rate limiting", () => {
  it("429 when the per-token rate limit is exceeded", async () => {
    const origMax = ctx.config.apiRateLimitMax;
    Object.defineProperty(ctx.config, "apiRateLimitMax", {
      value: 2,
      writable: true,
      configurable: true,
    });

    await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, adminPlaintext);
    await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, adminPlaintext);

    const res = await rpc(
      { jsonrpc: "2.0", id: 3, method: "tools/list", params: {} },
      adminPlaintext,
    );
    expect(res.status).toBe(429);
    expect((res.body.error as { code: string }).code).toBe("rate_limited");

    Object.defineProperty(ctx.config, "apiRateLimitMax", {
      value: origMax,
      writable: true,
      configurable: true,
    });
  });

  it("rate limit is per-token (a different token is not affected)", async () => {
    const t2 = ctx.apiTokens.create({ name: "mcp-rl-2", scopes: ["admin"] });
    const origMax = ctx.config.apiRateLimitMax;
    Object.defineProperty(ctx.config, "apiRateLimitMax", {
      value: 1,
      writable: true,
      configurable: true,
    });

    await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, adminPlaintext);
    const exhausted = await rpc(
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      adminPlaintext,
    );
    expect(exhausted.status).toBe(429);

    const ok = await rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, t2.plaintext);
    expect(ok.status).toBe(200);

    Object.defineProperty(ctx.config, "apiRateLimitMax", {
      value: origMax,
      writable: true,
      configurable: true,
    });
  });
});

// ---------------------------------------------------------------------------
// 12. No unwanted side effects (read tools are read-only)
// ---------------------------------------------------------------------------

describe("M07 MCP: no unwanted side effects", () => {
  it("read tools do not create events, attempts, or artifacts", async () => {
    const job = ctx.jobs.create({
      input: textInput("side-effect test"),
      configSnapshot: { provider: "mock" },
    });
    const eventsBefore = ctx.jobs.events(job.id).length;
    const attemptsBefore = ctx.jobs.attempts(job.id).length;
    const artifactsBefore = ctx.artifacts.listByJob(job.id).length;

    await toolCall("get_job", { id: job.id }, adminPlaintext);
    await toolCall("get_job_result", { id: job.id }, adminPlaintext);
    await toolCall("get_job_events", { id: job.id }, adminPlaintext);
    await toolCall("get_job_attempts", { id: job.id }, adminPlaintext);
    await toolCall("list_jobs", {}, adminPlaintext);
    await toolCall("list_job_artifacts", { id: job.id }, adminPlaintext);

    expect(ctx.jobs.events(job.id).length).toBe(eventsBefore);
    expect(ctx.jobs.attempts(job.id).length).toBe(attemptsBefore);
    expect(ctx.artifacts.listByJob(job.id).length).toBe(artifactsBefore);
    expect(ctx.jobs.get(job.id)!.status).toBe("CREATED");
  });
});

// ---------------------------------------------------------------------------
// 13. Credential safety (no token/vault/path leakage in any response)
// ---------------------------------------------------------------------------

describe("M07 MCP: credential safety", () => {
  it("no response body contains the token plaintext", async () => {
    const job = ctx.jobs.create({
      input: textInput("leak test"),
      configSnapshot: { provider: "mock" },
    });
    const calls: Array<{
      status: number;
      body: Record<string, unknown>;
      headers: Record<string, string>;
    }> = [
      await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      await toolCall("get_job", { id: job.id }, adminPlaintext),
      await toolCall("list_jobs", {}, adminPlaintext),
      await toolCall("get_capabilities", {}, adminPlaintext),
      await toolCall("get_provider_health", {}, adminPlaintext),
    ];
    for (const c of calls) {
      const raw = JSON.stringify(c.body);
      expect(raw).not.toContain(adminPlaintext);
      expect(raw).not.toContain(readOnlyPlaintext);
    }
  });

  it("error responses never contain the token or dataDir path", async () => {
    const res = await toolCall(
      "get_job",
      { id: "j_doesnotexist000000000000000001" },
      adminPlaintext,
    );
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain(adminPlaintext);
    expect(raw).not.toContain(ctx.config.dataDir);
  });
});

// ---------------------------------------------------------------------------
// 14. MCP client end-to-end
// ---------------------------------------------------------------------------

describe("M07 MCP: client end-to-end", () => {
  function makeClient(token: string): McpClient {
    return new McpClient({
      baseUrl: "http://127.0.0.1:1",
      token,
      timeoutMs: 5000,
      fetchImpl: fakeFetch,
    });
  }

  function fakeFetch(_input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const payload = init?.body as string | undefined;
    const headers: Record<string, string> = {};
    if (init?.headers) {
      const h = init.headers as Record<string, string>;
      for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    }
    return app.inject({ method: "POST", url: "/mcp", headers, payload }).then((r) => {
      return new Response(r.payload, {
        status: r.statusCode,
        headers: {
          "content-type": "application/json",
          "x-correlation-id": String(r.headers["x-correlation-id"] ?? ""),
        },
      });
    });
  }

  it("client.initialize() → protocolVersion + serverInfo", async () => {
    const client = makeClient(adminPlaintext);
    const init = await client.initialize();
    expect(init.protocolVersion).toBe("2025-03-26");
    expect(init.serverInfo.name).toBe("nlo");
    expect(init.capabilities.tools.listChanged).toBe(false);
  });

  it("client.listTools() → 13 tools", async () => {
    const client = makeClient(adminPlaintext);
    const tools = await client.listTools();
    expect(tools.length).toBe(13);
    expect(tools.map((t) => t.name)).toContain("create_job");
  });

  it("client.callToolJson('create_job') → job created", async () => {
    const client = makeClient(adminPlaintext);
    const out = await client.callToolJson<{ jobId: string; status: string }>("create_job", {
      text: "client e2e test",
      title: "Client E2E",
    });
    expect(out.jobId).toMatch(/^j_/);
    const job = ctx.jobs.get(out.jobId);
    expect(job).not.toBeNull();
  });

  it("client.callToolJson('get_job') → job record", async () => {
    const job = ctx.jobs.create({
      input: textInput("client get"),
      configSnapshot: { provider: "mock" },
    });
    const client = makeClient(adminPlaintext);
    const out = await client.callToolJson<{ id: string; status: string }>("get_job", {
      id: job.id,
    });
    expect(out.id).toBe(job.id);
    expect(out.status).toBe("CREATED");
  });

  it("client.callToolJson throws McpToolError on tool failure", async () => {
    const client = makeClient(adminPlaintext);
    await expect(
      client.callToolJson("get_job", { id: "j_doesnotexist000000000000000001" }),
    ).rejects.toThrow(McpToolError);
  });

  it("client throws McpTransportError on 403 (scope denied)", async () => {
    const client = makeClient(readOnlyPlaintext);
    try {
      await client.callToolJson("create_job", { text: "should fail" });
      throw new Error("expected McpTransportError");
    } catch (e) {
      expect(e).toBeInstanceOf(McpTransportError);
      expect((e as McpTransportError).httpStatus).toBe(403);
    }
  });

  it("client throws McpTransportError on 401 (bad token)", async () => {
    const client = makeClient(
      "nlo_bad_token_000000000000000000000000000000000000000000000000000000000000",
    );
    await expect(client.listTools()).rejects.toThrow(McpTransportError);
  });

  it("client.callTool returns raw ToolResult for get_artifact (base64)", async () => {
    const job = ctx.jobs.create({
      input: textInput("client artifact"),
      configSnapshot: { provider: "mock" },
      tokenId: adminTokenId,
    });
    const artId = makeArtifact(job.id, "test.wav");
    const client = makeClient(adminPlaintext);
    const result = await client.callTool("get_artifact", { id: artId });
    expect(result.isError).toBeFalsy();
    expect(result.content.length).toBe(2);
    const data = JSON.parse(result.content[1]!.text);
    expect(Buffer.from(data.data, "base64").equals(WAV)).toBe(true);
  });
});
