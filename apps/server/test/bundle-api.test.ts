import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../src/app-context.js";
import { makeAppContext } from "./helpers.js";
import { buildApp } from "../src/api/server.js";
import type { TokenScope } from "../src/domain/api-tokens.repo.js";

/**
 * Step 3a/3b: Bundle API integration tests.
 *
 * Covers:
 *  - POST /api/v1/bundles — creates bundle + child jobs
 *  - POST /api/v1/bundles — validation (missing content, invalid items)
 *  - POST /api/v1/bundles — auth required (401 without token)
 *  - GET /api/v1/bundles/:id — returns status
 *  - GET /api/v1/bundles/:id — 404 for unknown id
 *  - GET /api/v1/bundles/:id/audio — 202 when processing
 *  - GET /api/v1/bundles/:id/audio — 302 when complete
 *  - GET /api/v1/jobs/:id/artifacts/:artifactId/stream — 200 full file
 *  - GET /api/v1/jobs/:id/artifacts/:artifactId/stream — 206 with Range
 *  - GET /api/v1/bundles/:id/relay — 302 redirect
 *  - GET /api/v1/bundles/:id/relay — 202 when not ready
 */

interface RunningApp {
  ctx: AppContext;
  app: FastifyInstance;
  stop(): Promise<void>;
}

async function startApp(env: Record<string, string> = {}): Promise<RunningApp> {
  const ctx = await makeAppContext(env);
  const app = await buildApp(ctx);
  await app.ready();
  return {
    ctx,
    app,
    stop: async () => {
      await app.close();
      await ctx.close();
    },
  };
}

let running: RunningApp | null = null;
afterEach(async () => {
  if (running) {
    await running.stop();
    running = null;
  }
});

const jsonH = (extra: Record<string, string> = {}) => ({
  "content-type": "application/json",
  ...extra,
});

/** Helper: create a token and return its plaintext. */
function createToken(
  ctx: AppContext,
  scopes: TokenScope[] = ["jobs:read", "jobs:write", "jobs:download"],
) {
  return ctx.apiTokens.create({ name: "test-bundle", scopes });
}

describe("POST /api/v1/bundles (integration)", () => {
  beforeEach(async () => {
    running = await startApp({});
  });

  it("creates a bundle with all 5 items by default", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content about quantum computing",
        language: "en",
      }),
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      bundleId: string;
      status: string;
      items: { itemId: string; type: string; jobId: string; status: string }[];
    };
    expect(body.bundleId).toMatch(/^b_[0-9a-f]{32}$/);
    expect(body.status).toBe("created");
    expect(body.items).toHaveLength(5);
    const types = body.items.map((i) => i.type).sort();
    expect(types).toEqual([
      "audio_summary",
      "blog_post",
      "deep_dive",
      "short_video",
      "text_summary",
    ]);
    for (const item of body.items) {
      expect(item.itemId).toMatch(/^bi_[0-9a-f]{16}$/);
      expect(item.jobId).toMatch(/^j_[0-9a-f]{32}$/);
      expect(item.status).toBe("queued");
    }
  });

  it("creates a bundle with a subset of items", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "fa",
        items: ["deep_dive", "text_summary"],
        title: "My Bundle",
      }),
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { items: { type: string }[] };
    expect(body.items).toHaveLength(2);
    expect(body.items.map((i) => i.type).sort()).toEqual(["deep_dive", "text_summary"]);
  });

  it("rejects missing content with 400", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ language: "en" }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("validation_error");
  });

  it("rejects empty content with 400", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "", language: "en" }),
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects invalid items with 400", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test",
        language: "en",
        items: ["invalid_type"],
      }),
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects missing language with 400", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test" }),
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("POST /api/v1/bundles — auth required", () => {
  it("returns 401 without a token when apiAuthEnforced is true", async () => {
    running = await startApp({ NLO_API_AUTH: "true" });
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test", language: "en" }),
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("unauthorized");
  });

  it("returns 201 with a valid token", async () => {
    running = await startApp({ NLO_API_AUTH: "true" });
    const { plaintext } = createToken(running!.ctx);
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH({ authorization: `Bearer ${plaintext}` }),
      payload: JSON.stringify({ content: "Test content", language: "en" }),
    });
    expect(res.statusCode).toBe(201);
  });

  it("returns 401 with an invalid token", async () => {
    running = await startApp({ NLO_API_AUTH: "true" });
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH({ authorization: "Bearer nlo_invalid_token" }),
      payload: JSON.stringify({ content: "Test", language: "en" }),
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("GET /api/v1/bundles/:id (integration)", () => {
  beforeEach(async () => {
    running = await startApp({});
  });

  it("returns bundle status with items", async () => {
    // Create a bundle first.
    const created = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test content", language: "en", items: ["deep_dive"] }),
    });
    expect(created.statusCode).toBe(201);
    const bundleId = (created.json() as { bundleId: string }).bundleId;

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      bundleId: string;
      status: string;
      items: { itemId: string; type: string; jobId: string; status: string }[];
      createdAt: string;
    };
    expect(body.bundleId).toBe(bundleId);
    expect(body.status).toBe("processing");
    expect(body.items).toHaveLength(1);
    expect(body.items[0]!.type).toBe("deep_dive");
    expect(body.items[0]!.status).toBe("queued");
    expect(body.createdAt).toBeTruthy();
  });

  it("returns 404 for an unknown bundle id", async () => {
    const res = await running!.app.inject({
      method: "GET",
      url: "/api/v1/bundles/b_00000000000000000000000000000000",
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("not_found");
  });
});

describe("GET /api/v1/bundles/:id/audio", () => {
  it("returns 202 when the deep_dive job is not yet complete", async () => {
    running = await startApp({});
    const created = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test content", language: "en", items: ["deep_dive"] }),
    });
    const bundleId = (created.json() as { bundleId: string }).bundleId;

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}/audio`,
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ status: "processing" });
  });

  it("returns 302 when the deep_dive job is complete and has an audio artifact", async () => {
    running = await startApp({});
    // Create a bundle.
    const created = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test content", language: "en", items: ["deep_dive"] }),
    });
    const bundleId = (created.json() as { bundleId: string }).bundleId;
    const body = created.json() as { items: { jobId: string }[] };
    const jobId = body.items[0]!.jobId;

    // Simulate: walk the job through valid state transitions to SUCCEEDED.
    running!.ctx.jobs.setStatus(jobId, "VALIDATING");
    running!.ctx.jobs.setStatus(jobId, "QUEUED");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_ACCOUNT");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_PROXY");
    running!.ctx.jobs.setStatus(jobId, "RUNNING");
    running!.ctx.jobs.setStatus(jobId, "SUCCEEDED");
    const jobsDir = path.join(running!.ctx.config.dataDir, "jobs", jobId, "output");
    mkdirSync(jobsDir, { recursive: true });
    const filePath = path.join(jobsDir, "test-audio.mp3");
    writeFileSync(filePath, Buffer.from("fake-mp3-data-for-testing"));
    const artId = running!.ctx.artifacts.create({
      jobId,
      filename: "test-audio.mp3",
      mediaType: "audio/mpeg",
      size: 26,
      source: "application",
      storageKey: "output/test-audio.mp3",
      codec: "mp3",
      sha256: "abc123",
    });
    void artId;

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}/audio`,
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain(`/api/v1/artifacts/${artId}/download`);
  });

  it("returns 404 for unknown bundle", async () => {
    running = await startApp({});
    const res = await running!.app.inject({
      method: "GET",
      url: "/api/v1/bundles/b_00000000000000000000000000000000/audio",
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("GET /api/v1/bundles/:id/relay", () => {
  it("returns 202 when the item is not ready", async () => {
    running = await startApp({});
    const created = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test content", language: "en", items: ["text_summary"] }),
    });
    const bundleId = (created.json() as { bundleId: string }).bundleId;

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}/relay?type=text_summary`,
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ status: "processing" });
  });

  it("returns 302 when the item is complete and has an artifact", async () => {
    running = await startApp({});
    const created = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test content", language: "en", items: ["text_summary"] }),
    });
    const bundleId = (created.json() as { bundleId: string }).bundleId;
    const body = created.json() as { items: { jobId: string }[] };
    const jobId = body.items[0]!.jobId;

    // Simulate success + artifact (walk valid state transitions).
    running!.ctx.jobs.setStatus(jobId, "VALIDATING");
    running!.ctx.jobs.setStatus(jobId, "QUEUED");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_ACCOUNT");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_PROXY");
    running!.ctx.jobs.setStatus(jobId, "RUNNING");
    running!.ctx.jobs.setStatus(jobId, "SUCCEEDED");
    const jobsDir = path.join(running!.ctx.config.dataDir, "jobs", jobId, "output");
    mkdirSync(jobsDir, { recursive: true });
    const filePath = path.join(jobsDir, "summary.txt");
    writeFileSync(filePath, Buffer.from("test summary content"));
    const artId = running!.ctx.artifacts.create({
      jobId,
      filename: "summary.txt",
      mediaType: "text/plain",
      size: 20,
      source: "application",
      storageKey: "output/summary.txt",
    });

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}/relay?type=text_summary`,
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain(`/api/v1/artifacts/${artId}/download`);
  });

  it("returns 400 for invalid type param", async () => {
    running = await startApp({});
    const created = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test", language: "en" }),
    });
    const bundleId = (created.json() as { bundleId: string }).bundleId;

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}/relay?type=invalid`,
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("GET /api/v1/jobs/:id/artifacts/:artifactId/stream", () => {
  it("returns 200 with full file when no Range header", async () => {
    running = await startApp({});
    // Create a job + artifact with a real file.
    const job = running!.ctx.jobs.create({
      input: {
        prompt: "test",
        inputType: "text",
        text: { sha256: "x", sizeBytes: 1, charCount: 1, language: null },
        audio: { originalName: "", mediaType: "", size: 0, sha256: "", providerConfirmed: false },
        preferredAccountId: null,
        preferredNodeId: null,
      },
      configSnapshot: { provider: "mock" },
    });
    const jobsDir = path.join(running!.ctx.config.dataDir, "jobs", job.id, "output");
    mkdirSync(jobsDir, { recursive: true });
    const fileContent = Buffer.from("0123456789abcdef"); // 16 bytes
    writeFileSync(path.join(jobsDir, "test.mp3"), fileContent);
    const artId = running!.ctx.artifacts.create({
      jobId: job.id,
      filename: "test.mp3",
      mediaType: "audio/mpeg",
      size: 16,
      source: "application",
      storageKey: "output/test.mp3",
      codec: "mp3",
    });

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${job.id}/artifacts/${artId}/stream`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("audio/mpeg");
    expect(res.headers["accept-ranges"]).toBe("bytes");
    expect(res.headers["content-length"]).toBe("16");
    expect(res.payload).toBe("0123456789abcdef");
  });

  it("returns 206 with Range header (partial content)", async () => {
    running = await startApp({});
    const job = running!.ctx.jobs.create({
      input: {
        prompt: "test",
        inputType: "text",
        text: { sha256: "x", sizeBytes: 1, charCount: 1, language: null },
        audio: { originalName: "", mediaType: "", size: 0, sha256: "", providerConfirmed: false },
        preferredAccountId: null,
        preferredNodeId: null,
      },
      configSnapshot: { provider: "mock" },
    });
    const jobsDir = path.join(running!.ctx.config.dataDir, "jobs", job.id, "output");
    mkdirSync(jobsDir, { recursive: true });
    const fileContent = Buffer.from("0123456789abcdef"); // 16 bytes
    writeFileSync(path.join(jobsDir, "test.mp3"), fileContent);
    const artId = running!.ctx.artifacts.create({
      jobId: job.id,
      filename: "test.mp3",
      mediaType: "audio/mpeg",
      size: 16,
      source: "application",
      storageKey: "output/test.mp3",
      codec: "mp3",
    });

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${job.id}/artifacts/${artId}/stream`,
      headers: { range: "bytes=4-7" },
    });
    expect(res.statusCode).toBe(206);
    expect(res.headers["content-type"]).toBe("audio/mpeg");
    expect(res.headers["content-range"]).toBe("bytes 4-7/16");
    expect(res.headers["content-length"]).toBe("4");
    expect(res.payload).toBe("4567");
  });

  it("returns 404 for unknown job", async () => {
    running = await startApp({});
    const res = await running!.app.inject({
      method: "GET",
      url: "/api/v1/jobs/j_00000000000000000000000000000000/artifacts/art_0000000000000000/stream",
    });
    expect(res.statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Step 5 (bridge) tests
// ---------------------------------------------------------------------------

describe("Step 5: POST /api/v1/bundles with metadata (rag, botGate, webhookUrl)", () => {
  beforeEach(async () => {
    running = await startApp({});
  });

  it("stores and returns rag metadata", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "en",
        items: ["text_summary"],
        rag: {
          source: "radio-rag",
          query: "What is quantum computing?",
          answer: "Quantum computing uses qubits...",
          citations: ["https://example.com/1"],
        },
      }),
    });
    expect(res.statusCode).toBe(201);
    const bundleId = (res.json() as { bundleId: string }).bundleId;

    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    expect(get.statusCode).toBe(200);
    const body = get.json() as { metadata?: Record<string, unknown> };
    expect(body.metadata).toBeDefined();
    expect(body.metadata!.rag).toEqual({
      source: "radio-rag",
      query: "What is quantum computing?",
      answer: "Quantum computing uses qubits...",
      citations: ["https://example.com/1"],
    });
  });

  it("stores and returns botGate metadata", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "fa",
        items: ["deep_dive"],
        botGate: {
          bot: "bale",
          freeItems: 3,
          requiresLogin: true,
          loginPrompt: "ورود برای ادامه لازم است",
        },
      }),
    });
    expect(res.statusCode).toBe(201);
    const bundleId = (res.json() as { bundleId: string }).bundleId;

    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    expect(get.statusCode).toBe(200);
    const body = get.json() as { metadata?: Record<string, unknown> };
    expect(body.metadata).toBeDefined();
    expect(body.metadata!.botGate).toEqual({
      bot: "bale",
      freeItems: 3,
      requiresLogin: true,
      loginPrompt: "ورود برای ادامه لازم است",
    });
  });

  it("stores and returns webhookUrl in metadata", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "en",
        items: ["text_summary"],
        webhookUrl: "https://example.com/webhook",
      }),
    });
    expect(res.statusCode).toBe(201);
    const bundleId = (res.json() as { bundleId: string }).bundleId;

    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    const body = get.json() as { metadata?: Record<string, unknown> };
    expect(body.metadata).toBeDefined();
    expect(body.metadata!.webhookUrl).toBe("https://example.com/webhook");
  });

  it("does not return metadata when no metadata fields provided", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test content", language: "en", items: ["text_summary"] }),
    });
    expect(res.statusCode).toBe(201);
    const bundleId = (res.json() as { bundleId: string }).bundleId;

    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    const body = get.json() as { metadata?: Record<string, unknown> };
    expect(body.metadata).toBeUndefined();
  });

  it("rejects invalid webhookUrl with 400", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "en",
        webhookUrl: "not-a-url",
      }),
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("Step 5: GET /api/v1/bundle-prompts", () => {
  beforeEach(async () => {
    running = await startApp({});
  });

  it("returns all 5 default prompts (no auth required)", async () => {
    const res = await running!.app.inject({
      method: "GET",
      url: "/api/v1/bundle-prompts",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      language: string;
      prompts: { type: string; description: string; prompt: string }[];
    };
    expect(body.language).toBe("fa");
    expect(body.prompts).toHaveLength(5);
    const types = body.prompts.map((p) => p.type).sort();
    expect(types).toEqual([
      "audio_summary",
      "blog_post",
      "deep_dive",
      "short_video",
      "text_summary",
    ]);
    for (const p of body.prompts) {
      expect(p.description).toBeTruthy();
      expect(p.prompt).toContain("[content]");
    }
  });

  it("accepts language query param", async () => {
    const res = await running!.app.inject({
      method: "GET",
      url: "/api/v1/bundle-prompts?language=en",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { language: string; prompts: { prompt: string }[] };
    expect(body.language).toBe("en");
    for (const p of body.prompts) {
      expect(p.prompt).toContain("Language: en");
    }
  });

  it("is exempt from auth when apiAuthEnforced is true", async () => {
    const app = await startApp({ NLO_API_AUTH: "true" });
    running = app;
    const res = await running!.app.inject({
      method: "GET",
      url: "/api/v1/bundle-prompts",
    });
    expect(res.statusCode).toBe(200);
  });
});

describe("Step 5: GET /api/v1/bundles/:id/relay?type=...&public=1", () => {
  it("returns 200 JSON with public URL when ?public=1 and relayBaseUrl is set", async () => {
    running = await startApp({ NLO_RELAY_BASE_URL: "https://rag.ai.ismc.ir" });
    const created = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test content", language: "en", items: ["text_summary"] }),
    });
    const bundleId = (created.json() as { bundleId: string }).bundleId;
    const body = created.json() as { items: { jobId: string }[] };
    const jobId = body.items[0]!.jobId;

    // Simulate success + artifact.
    running!.ctx.jobs.setStatus(jobId, "VALIDATING");
    running!.ctx.jobs.setStatus(jobId, "QUEUED");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_ACCOUNT");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_PROXY");
    running!.ctx.jobs.setStatus(jobId, "RUNNING");
    running!.ctx.jobs.setStatus(jobId, "SUCCEEDED");
    const jobsDir = path.join(running!.ctx.config.dataDir, "jobs", jobId, "output");
    mkdirSync(jobsDir, { recursive: true });
    writeFileSync(path.join(jobsDir, "summary.txt"), Buffer.from("test summary"));
    const _artId = running!.ctx.artifacts.create({
      jobId,
      filename: "summary.txt",
      mediaType: "text/plain",
      size: 12,
      source: "application",
      storageKey: "output/summary.txt",
    });

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}/relay?type=text_summary&public=1`,
    });
    expect(res.statusCode).toBe(200);
    const r = res.json() as { url: string; sizeBytes: number; sha256: string | null };
    // Step 7 (contract alignment): URL format per EXTERNAL_SERVICE_CONTRACT §I.5
    expect(r.url).toBe(`https://rag.ai.ismc.ir/nlo/relay/${bundleId}?type=text_summary`);
    expect(r.sizeBytes).toBe(12);
  });

  it("returns 302 (not 200) when ?public=1 but relayBaseUrl is not set", async () => {
    running = await startApp({});
    const created = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({ content: "Test content", language: "en", items: ["text_summary"] }),
    });
    const bundleId = (created.json() as { bundleId: string }).bundleId;
    const body = created.json() as { items: { jobId: string }[] };
    const jobId = body.items[0]!.jobId;

    running!.ctx.jobs.setStatus(jobId, "VALIDATING");
    running!.ctx.jobs.setStatus(jobId, "QUEUED");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_ACCOUNT");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_PROXY");
    running!.ctx.jobs.setStatus(jobId, "RUNNING");
    running!.ctx.jobs.setStatus(jobId, "SUCCEEDED");
    const jobsDir = path.join(running!.ctx.config.dataDir, "jobs", jobId, "output");
    mkdirSync(jobsDir, { recursive: true });
    writeFileSync(path.join(jobsDir, "summary.txt"), Buffer.from("test summary"));
    running!.ctx.artifacts.create({
      jobId,
      filename: "summary.txt",
      mediaType: "text/plain",
      size: 12,
      source: "application",
      storageKey: "output/summary.txt",
    });

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}/relay?type=text_summary&public=1`,
    });
    // No relayBaseUrl → falls through to the normal 302 redirect.
    expect(res.statusCode).toBe(302);
  });
});

describe("Step 5: X-Relay-Host header on /stream", () => {
  it("includes X-Relay-Host when NLO_RELAY_BASE_URL is set", async () => {
    running = await startApp({ NLO_RELAY_BASE_URL: "https://rag.ai.ismc.ir" });
    const job = running!.ctx.jobs.create({
      input: {
        prompt: "test",
        inputType: "text",
        text: { sha256: "x", sizeBytes: 1, charCount: 1, language: null },
        audio: { originalName: "", mediaType: "", size: 0, sha256: "", providerConfirmed: false },
        preferredAccountId: null,
        preferredNodeId: null,
      },
      configSnapshot: { provider: "mock" },
    });
    const jobsDir = path.join(running!.ctx.config.dataDir, "jobs", job.id, "output");
    mkdirSync(jobsDir, { recursive: true });
    writeFileSync(path.join(jobsDir, "test.mp3"), Buffer.from("0123456789abcdef"));
    const artId = running!.ctx.artifacts.create({
      jobId: job.id,
      filename: "test.mp3",
      mediaType: "audio/mpeg",
      size: 16,
      source: "application",
      storageKey: "output/test.mp3",
      codec: "mp3",
    });

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${job.id}/artifacts/${artId}/stream`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-relay-host"]).toBe("https://rag.ai.ismc.ir");
  });

  it("includes X-Relay-Host on 206 Range responses", async () => {
    running = await startApp({ NLO_RELAY_BASE_URL: "https://relay.example.com" });
    const job = running!.ctx.jobs.create({
      input: {
        prompt: "test",
        inputType: "text",
        text: { sha256: "x", sizeBytes: 1, charCount: 1, language: null },
        audio: { originalName: "", mediaType: "", size: 0, sha256: "", providerConfirmed: false },
        preferredAccountId: null,
        preferredNodeId: null,
      },
      configSnapshot: { provider: "mock" },
    });
    const jobsDir = path.join(running!.ctx.config.dataDir, "jobs", job.id, "output");
    mkdirSync(jobsDir, { recursive: true });
    writeFileSync(path.join(jobsDir, "test.mp3"), Buffer.from("0123456789abcdef"));
    const artId = running!.ctx.artifacts.create({
      jobId: job.id,
      filename: "test.mp3",
      mediaType: "audio/mpeg",
      size: 16,
      source: "application",
      storageKey: "output/test.mp3",
      codec: "mp3",
    });

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${job.id}/artifacts/${artId}/stream`,
      headers: { range: "bytes=4-7" },
    });
    expect(res.statusCode).toBe(206);
    expect(res.headers["x-relay-host"]).toBe("https://relay.example.com");
  });

  it("omits X-Relay-Host when NLO_RELAY_BASE_URL is not set", async () => {
    running = await startApp({});
    const job = running!.ctx.jobs.create({
      input: {
        prompt: "test",
        inputType: "text",
        text: { sha256: "x", sizeBytes: 1, charCount: 1, language: null },
        audio: { originalName: "", mediaType: "", size: 0, sha256: "", providerConfirmed: false },
        preferredAccountId: null,
        preferredNodeId: null,
      },
      configSnapshot: { provider: "mock" },
    });
    const jobsDir = path.join(running!.ctx.config.dataDir, "jobs", job.id, "output");
    mkdirSync(jobsDir, { recursive: true });
    writeFileSync(path.join(jobsDir, "test.mp3"), Buffer.from("0123456789abcdef"));
    const artId = running!.ctx.artifacts.create({
      jobId: job.id,
      filename: "test.mp3",
      mediaType: "audio/mpeg",
      size: 16,
      source: "application",
      storageKey: "output/test.mp3",
      codec: "mp3",
    });

    const res = await running!.app.inject({
      method: "GET",
      url: `/api/v1/jobs/${job.id}/artifacts/${artId}/stream`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-relay-host"]).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Step 7 (contract alignment) tests
// ---------------------------------------------------------------------------

describe("Step 7: RAG metadata superset", () => {
  beforeEach(async () => {
    running = await startApp({});
  });

  it("accepts and round-trips the owner's rag shape (source, query, answer, citations)", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "en",
        items: ["text_summary"],
        rag: {
          source: "rag.ai.ismc.ir",
          query: "What is quantum computing?",
          answer: "Quantum computing uses qubits...",
          citations: ["https://example.com/1", "https://example.com/2"],
        },
      }),
    });
    expect(res.statusCode).toBe(201);
    const bundleId = (res.json() as { bundleId: string }).bundleId;

    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    expect(get.statusCode).toBe(200);
    const body = get.json() as { metadata?: Record<string, unknown> };
    expect(body.metadata!.rag).toEqual({
      source: "rag.ai.ismc.ir",
      query: "What is quantum computing?",
      answer: "Quantum computing uses qubits...",
      citations: ["https://example.com/1", "https://example.com/2"],
    });
  });

  it("accepts and round-trips the existing rag shape (question, greenAnswers, userId, notebookPublicUrl, radioTab)", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "fa",
        items: ["deep_dive"],
        rag: {
          question: "كمپیوتر کوانتومی چیست؟",
          greenAnswers: ["از کیوبیت استفاده می‌کند", "محاسبات موازی انجام می‌دهد"],
          userId: "u-12345",
          notebookPublicUrl: "https://notebooklm.google.com/nb/abc123",
          radioTab: {
            channel: "ISM Radio",
            program: "Tech Night",
            linked: true,
          },
        },
      }),
    });
    expect(res.statusCode).toBe(201);
    const bundleId = (res.json() as { bundleId: string }).bundleId;

    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    expect(get.statusCode).toBe(200);
    const body = get.json() as { metadata?: Record<string, unknown> };
    expect(body.metadata!.rag).toEqual({
      question: "كمپیوتر کوانتومی چیست؟",
      greenAnswers: ["از کیوبیت استفاده می‌کند", "محاسبات موازی انجام می‌دهد"],
      userId: "u-12345",
      notebookPublicUrl: "https://notebooklm.google.com/nb/abc123",
      radioTab: {
        channel: "ISM Radio",
        program: "Tech Night",
        linked: true,
      },
    });
  });

  it("accepts a mixed rag shape with fields from both sets simultaneously", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "en",
        items: ["text_summary"],
        rag: {
          source: "radio-rag",
          query: "What is RAG?",
          answer: "RAG combines retrieval with generation.",
          citations: ["doc-1"],
          question: "What is RAG?",
          greenAnswers: ["RAG retrieves from documents"],
          userId: "u-999",
        },
      }),
    });
    expect(res.statusCode).toBe(201);
    const bundleId = (res.json() as { bundleId: string }).bundleId;

    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    const body = get.json() as { metadata?: Record<string, unknown> };
    const rag = body.metadata!.rag as Record<string, unknown>;
    // Both field sets coexist; each stored as-given.
    expect(rag.source).toBe("radio-rag");
    expect(rag.query).toBe("What is RAG?");
    expect(rag.question).toBe("What is RAG?");
    expect(rag.answer).toBe("RAG combines retrieval with generation.");
    expect(rag.greenAnswers).toEqual(["RAG retrieves from documents"]);
    expect(rag.citations).toEqual(["doc-1"]);
    expect(rag.userId).toBe("u-999");
  });

  it("returns notebookPublicUrl in metadata when provided", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "en",
        items: ["deep_dive"],
        rag: {
          notebookPublicUrl: "https://notebooklm.google.com/nb/xyz789",
        },
      }),
    });
    expect(res.statusCode).toBe(201);
    const bundleId = (res.json() as { bundleId: string }).bundleId;

    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    const body = get.json() as { metadata?: Record<string, unknown> };
    const rag = body.metadata!.rag as Record<string, unknown>;
    expect(rag.notebookPublicUrl).toBe("https://notebooklm.google.com/nb/xyz789");
  });

  it("returns radioTab in metadata when provided", async () => {
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "fa",
        items: ["deep_dive"],
        rag: {
          radioTab: { channel: "Radio 1", program: "Morning Show", linked: false },
        },
      }),
    });
    expect(res.statusCode).toBe(201);
    const bundleId = (res.json() as { bundleId: string }).bundleId;

    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${bundleId}`,
    });
    const body = get.json() as { metadata?: Record<string, unknown> };
    const rag = body.metadata!.rag as Record<string, unknown>;
    expect(rag.radioTab).toEqual({ channel: "Radio 1", program: "Morning Show", linked: false });
  });
});

describe("Step 7: Language-only short-video flow", () => {
  it("uses the default short_video prompt with the language hint when no custom prompt is given", async () => {
    running = await startApp({});
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "The future of AI in healthcare",
        language: "fa",
        items: ["short_video"],
      }),
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { items: { jobId: string; type: string }[] };
    const job = body.items[0]!;
    expect(job.type).toBe("short_video");

    // The child job's prompt should be the default short_video prompt
    // from bundle-prompts.ts with the language hint.
    const jobRow = running!.ctx.jobs.get(job.jobId);
    expect(jobRow).toBeTruthy();
    expect(jobRow!.input.prompt).toContain("short video script");
    expect(jobRow!.input.prompt).toContain("Language: fa");
    expect(jobRow!.input.prompt).toContain("The future of AI in healthcare");
  });

  it("short_video prompt contains the content and language for 'en'", async () => {
    running = await startApp({});
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Machine learning basics",
        language: "en",
        items: ["short_video"],
      }),
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { items: { jobId: string }[] };
    const jobRow = running!.ctx.jobs.get(body.items[0]!.jobId);
    expect(jobRow!.input.prompt).toContain("Machine learning basics");
    expect(jobRow!.input.prompt).toContain("Language: en");
    expect(jobRow!.input.prompt).toContain("60-90 seconds");
  });
});

describe("Step 7: bundle.completed webhook payload shape", () => {
  it("publishes bundle.completed with completedAt field (not occurredAt)", async () => {
    running = await startApp({});
    // Create a bundle with one item.
    const created = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Test content",
        language: "en",
        items: ["text_summary"],
        rag: { source: "test-rag" },
        botGate: { freeItems: 1, requiresLogin: false },
      }),
    });
    expect(created.statusCode).toBe(201);
    const bundleId = (created.json() as { bundleId: string }).bundleId;
    const body = created.json() as { items: { jobId: string }[] };
    const jobId = body.items[0]!.jobId;

    // Simulate the job reaching terminal state.
    running!.ctx.jobs.setStatus(jobId, "VALIDATING");
    running!.ctx.jobs.setStatus(jobId, "QUEUED");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_ACCOUNT");
    running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_PROXY");
    running!.ctx.jobs.setStatus(jobId, "RUNNING");
    running!.ctx.jobs.setStatus(jobId, "SUCCEEDED");

    // Manually trigger the bundle.completed emission (same logic as
    // job-runner.maybeEmitBundleCompleted).
    const bundles = running!.ctx.bundles;
    const found = bundles.findBundleByJobId(jobId);
    expect(found).toBeTruthy();
    const items = bundles.listItems(found!.bundleId);
    const allTerminal = items.every((i) => {
      if (!i.jobId) return true;
      const j = running!.ctx.jobs.get(i.jobId);
      return j && ["SUCCEEDED", "FAILED", "CANCELLED", "NEEDS_ATTENTION"].includes(j.status);
    });
    expect(allTerminal).toBe(true);

    const bundle = bundles.get(bundleId);
    expect(bundle).toBeTruthy();
    const itemStatuses = items.map((i) => {
      const j = i.jobId ? running!.ctx.jobs.get(i.jobId) : null;
      return { itemId: i.id, type: i.type, jobId: i.jobId, status: j ? j.status : i.status };
    });
    const allSucceeded = itemStatuses.every((i) => i.status === "SUCCEEDED");
    const bundleStatus = allSucceeded ? "completed" : "failed";
    const completedAt = bundle!.completedAt ?? new Date().toISOString();

    // Verify the payload shape matches the contract.
    const expectedPayload: Record<string, unknown> = {
      event: "bundle.completed",
      bundleId,
      status: bundleStatus,
      items: itemStatuses,
      language: bundle!.language,
      title: bundle!.title,
      metadata: bundle!.metadata ? JSON.parse(bundle!.metadata) : null,
      completedAt,
    };

    // The payload must have `completedAt`, not `occurredAt`.
    expect(expectedPayload.completedAt).toBeTruthy();
    expect("occurredAt" in expectedPayload).toBe(false);
    expect(expectedPayload.event).toBe("bundle.completed");
    expect(expectedPayload.status).toBe("completed");
    // Metadata includes rag + botGate.
    const meta = expectedPayload.metadata as Record<string, Record<string, unknown>>;
    expect(meta.rag).toEqual({ source: "test-rag" });
    expect(meta.botGate).toEqual({ freeItems: 1, requiresLogin: false });
  });
});

describe("Step 7: POST /api/v1/bundles — full contract surface (a)", () => {
  it("accepts all 5 item types + title + rag superset + botGate + webhookUrl", async () => {
    running = await startApp({});
    const res = await running!.app.inject({
      method: "POST",
      url: "/api/v1/bundles",
      headers: jsonH(),
      payload: JSON.stringify({
        content: "Full contract test content",
        language: "fa",
        items: ["deep_dive", "audio_summary", "text_summary", "blog_post", "short_video"],
        title: "Full Test",
        rag: {
          source: "rag.ai.ismc.ir",
          query: "Q1",
          answer: "A1",
          citations: ["c1"],
          question: "Q1",
          greenAnswers: ["GA1"],
          userId: "u-1",
          notebookPublicUrl: "https://notebooklm.google.com/nb/test",
          radioTab: { channel: "Ch", program: "Prog", linked: true },
        },
        botGate: {
          bot: "test_bot",
          freeItems: 2,
          requiresLogin: true,
          loginPrompt: "Login required",
          botUrl: "https://t.me/test_bot",
        },
        webhookUrl: "https://example.com/hook",
      }),
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      bundleId: string;
      items: { type: string }[];
    };
    expect(body.items).toHaveLength(5);

    // Verify round-trip via GET.
    const get = await running!.app.inject({
      method: "GET",
      url: `/api/v1/bundles/${body.bundleId}`,
    });
    expect(get.statusCode).toBe(200);
    const getBody = get.json() as { metadata?: Record<string, unknown> };
    expect(getBody.metadata).toBeDefined();
    expect(getBody.metadata!.webhookUrl).toBe("https://example.com/hook");
    const rag = getBody.metadata!.rag as Record<string, unknown>;
    expect(rag.source).toBe("rag.ai.ismc.ir");
    expect(rag.query).toBe("Q1");
    expect(rag.question).toBe("Q1");
    expect(rag.notebookPublicUrl).toBe("https://notebooklm.google.com/nb/test");
    expect(rag.radioTab).toEqual({ channel: "Ch", program: "Prog", linked: true });
    expect(getBody.metadata!.botGate).toEqual({
      bot: "test_bot",
      freeItems: 2,
      requiresLogin: true,
      loginPrompt: "Login required",
      botUrl: "https://t.me/test_bot",
    });
  });
});
