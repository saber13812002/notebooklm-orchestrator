import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { ApiCodes } from "@nlo/shared";
import { buildApp } from "../src/api/server.js";
import { makeAppContext, addAccount, addNode, markHealthy, createJob } from "./helpers.js";
import type { AppContext } from "../src/app-context.js";

/**
 * M03-A — External REST client acceptance (in-process).
 *
 * Models an external consumer talking to the versioned REST surface
 * (`/api/v1/*`) over HTTP. Every flow uses the public API only — no
 * repo/service internals beyond setup — and asserts the documented
 * contract: status codes, body shapes, the error envelope
 * (`{ error: { code, message } }`), and job-id format (`j_<hex32>`).
 *
 * The in-process app uses the mock provider (NLO_PROVIDER default) with
 * the queue running (not stopped), so jobs actually execute to a terminal
 * state and artifacts are produced — exactly what an external client
 * observes against a real instance. Live NotebookLM execution is NOT
 * covered (M02 scope).
 *
 * Flows (15): health, job create from-text, poll-to-terminal, events,
 * attempts, artifact list, artifact download, job list (filter+page),
 * cancel (CREATED job -> CANCELLED; RUNNING variant), requeue
 * (NEEDS_ATTENTION -> QUEUED; 409 on other states), 404 error envelope,
 * accounts CRUD, proxies CRUD, settings GET/PUT, templates (not
 * implemented — 404 documented as drift D-M03-1).
 */

interface RunningApp {
  ctx: AppContext;
  app: FastifyInstance;
  stop(): Promise<void>;
}

async function startApp(env: Record<string, string> = {}): Promise<RunningApp> {
  const ctx = await makeAppContext(env);
  // NOTE: the queue is NOT stopped (unlike makeAppContext's HTTP-only mode) —
  // jobs created via HTTP actually execute to a terminal state, exactly what
  // an external client observes. The runner's own state machine drives the
  // job's real statuses (CREATED -> ... -> RUNNING -> SUCCEEDED).
  void ctx.queue.start();
  const app = await buildApp(ctx);
  await app.ready();
  return {
    ctx,
    app,
    stop: async () => {
      await ctx.queue.stop();
      await app.close();
      await ctx.close();
    },
  };
}

/** Poll a job over HTTP until terminal or deadline. Returns last body. */
async function pollToTerminal(
  app: FastifyInstance,
  id: string,
  deadlineMs = 30_000,
): Promise<Record<string, unknown>> {
  const terminal = new Set(["SUCCEEDED", "FAILED", "CANCELLED", "NEEDS_ATTENTION"]);
  const t0 = Date.now();
  let last: Record<string, unknown> = {};
  for (;;) {
    const res = await app.inject({ method: "GET", url: `/api/v1/jobs/${id}` });
    expect(res.statusCode).toBe(200);
    last = res.json() as Record<string, unknown>;
    if (terminal.has(String(last.status))) return last;
    if (Date.now() - t0 > deadlineMs) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
}

let running: RunningApp | null = null;
afterEach(async () => {
  if (running) {
    await running.stop();
    running = null;
  }
});

describe("M03-A: external REST client acceptance (in-process, mock provider)", () => {
  // --- 1. Health ---------------------------------------------------------
  it("F01: GET /api/health -> 200 {ok:true} and /api/health/ready -> 200", async () => {
    running = await startApp({});
    const h = await running.app.inject({ method: "GET", url: "/api/health" });
    expect(h.statusCode).toBe(200);
    expect(h.json().ok).toBe(true);

    const r = await running.app.inject({ method: "GET", url: "/api/health/ready" });
    expect(r.statusCode).toBe(200);
  });

  // --- 2-7. Job lifecycle -------------------------------------------------
  describe("job lifecycle (from-text)", () => {
    beforeEach(async () => {
      running = await startApp({});
      addAccount(running.ctx.accounts, "ext-client");
      const node = addNode(running.ctx.proxies, running.ctx.vault, "node-1");
      markHealthy(running.ctx.proxies, node.id);
    });

    it("F02: POST /notebooks/from-text -> 202 with j_<hex32> jobId", async () => {
      const res = await running!.app.inject({
        method: "POST",
        url: "/api/v1/notebooks/from-text",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({
          title: "M03 external client",
          text: "External acceptance text: one two three four five.",
        }),
      });
      expect(res.statusCode).toBe(202);
      const body = res.json() as { jobId: string; status: string; statusUrl: string };
      expect(body.jobId).toMatch(/^j_[0-9a-f]{32}$/);
      expect(body.status).toBe("CREATED");
      expect(body.statusUrl).toBe(`/api/v1/jobs/${body.jobId}`);
    });

    it("F03: poll GET /jobs/:id -> terminal SUCCEEDED (mock provider)", async () => {
      const created = await running!.app.inject({
        method: "POST",
        url: "/api/v1/notebooks/from-text",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ text: "Poll me to a terminal state." }),
      });
      const jobId = (created.json() as { jobId: string }).jobId;
      const final = await pollToTerminal(running!.app, jobId);
      expect(final.status).toBe("SUCCEEDED");
      expect(final.progress).toBe(100);
    }, 30_000);

    it("F04: GET /jobs/:id/events -> 200 timeline array", async () => {
      const created = await running!.app.inject({
        method: "POST",
        url: "/api/v1/notebooks/from-text",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ text: "Events timeline text." }),
      });
      const jobId = (created.json() as { jobId: string }).jobId;
      await pollToTerminal(running!.app, jobId);

      const res = await running!.app.inject({ method: "GET", url: `/api/v1/jobs/${jobId}/events` });
      expect(res.statusCode).toBe(200);
      const events = res.json() as { type: string }[];
      expect(Array.isArray(events)).toBe(true);
      expect(events.length).toBeGreaterThan(0);
      const types = events.map((e) => e.type);
      expect(types).toContain("succeeded");
    }, 30_000);

    it("F05: GET /jobs/:id/attempts -> 200 attempt history (one ok attempt)", async () => {
      const created = await running!.app.inject({
        method: "POST",
        url: "/api/v1/notebooks/from-text",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ text: "Attempts history text." }),
      });
      const jobId = (created.json() as { jobId: string }).jobId;
      await pollToTerminal(running!.app, jobId);

      const res = await running!.app.inject({
        method: "GET",
        url: `/api/v1/jobs/${jobId}/attempts`,
      });
      expect(res.statusCode).toBe(200);
      const attempts = res.json() as { outcome: string }[];
      expect(attempts.length).toBe(1);
      expect(attempts[0]!.outcome).toBe("ok");
    }, 30_000);

    it("F06+07: GET /jobs/:id/artifacts -> list; download -> exact bytes + headers", async () => {
      const created = await running!.app.inject({
        method: "POST",
        url: "/api/v1/notebooks/from-text",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ title: "Artifact job", text: "Artifact download text." }),
      });
      const jobId = (created.json() as { jobId: string }).jobId;
      await pollToTerminal(running!.app, jobId);

      const list = await running!.app.inject({
        method: "GET",
        url: `/api/v1/jobs/${jobId}/artifacts`,
      });
      expect(list.statusCode).toBe(200);
      const arts = list.json() as {
        id: string;
        size: number;
        mediaType: string;
        downloadUrl: string;
      }[];
      expect(arts.length).toBeGreaterThan(0);
      const art = arts[0]!;
      expect(art.id).toMatch(/^art_/);
      expect(art.size).toBeGreaterThan(0);
      expect(art.downloadUrl).toBe(`/api/v1/artifacts/${art.id}/download`);

      const dl = await running!.app.inject({
        method: "GET",
        url: `/api/v1/jobs/${jobId}/artifacts/${art.id}`,
      });
      expect(dl.statusCode).toBe(200);
      expect(dl.headers["content-type"]).toBe(art.mediaType);
      expect(dl.headers["content-length"]).toBe(String(art.size));
      expect(dl.rawPayload.length).toBe(art.size);
    }, 30_000);

    it("F08: GET /jobs?status=&search=&limit=&offset= -> paginated envelope", async () => {
      // Seed: 2 jobs via HTTP, 1 via repo (distinct prompt for search).
      for (const t of ["alpha filter text", "beta filter text"]) {
        const c = await running!.app.inject({
          method: "POST",
          url: "/api/v1/notebooks/from-text",
          headers: { "content-type": "application/json" },
          payload: JSON.stringify({ text: t }),
        });
        expect(c.statusCode).toBe(202);
      }
      const seed = createJob(running!.ctx.jobs, "gamma seed prompt");

      // All jobs (CREATED + terminal mix) — envelope shape.
      const all = await running!.app.inject({ method: "GET", url: "/api/v1/jobs" });
      expect(all.statusCode).toBe(200);
      const env = all.json() as { items: { id: string }[]; total: number };
      expect(env.total).toBeGreaterThanOrEqual(3);
      expect(env.items.length).toBeGreaterThan(0);

      // Status filter: the repo-seeded job is still CREATED.
      const byStatus = await running!.app.inject({
        method: "GET",
        url: "/api/v1/jobs?status=CREATED",
      });
      expect(byStatus.statusCode).toBe(200);
      const createdEnv = byStatus.json() as { items: { id: string }[]; total: number };
      expect(createdEnv.items.some((j) => j.id === seed.id)).toBe(true);

      // Search filter matches on prompt text.
      const bySearch = await running!.app.inject({
        method: "GET",
        url: "/api/v1/jobs?search=gamma%20seed",
      });
      expect(bySearch.statusCode).toBe(200);
      const searchEnv = bySearch.json() as { items: { id: string }[]; total: number };
      expect(searchEnv.total).toBe(1);
      expect(searchEnv.items[0]!.id).toBe(seed.id);

      // Pagination: limit=1, offset=0 then offset=1.
      const p0 = await running!.app.inject({ method: "GET", url: "/api/v1/jobs?limit=1&offset=0" });
      const p1 = await running!.app.inject({ method: "GET", url: "/api/v1/jobs?limit=1&offset=1" });
      expect((p0.json() as { items: unknown[] }).items).toHaveLength(1);
      expect((p1.json() as { items: unknown[] }).items).toHaveLength(1);
      expect((p0.json() as { items: { id: string }[] }).items[0]!.id).not.toBe(
        (p1.json() as { items: { id: string }[] }).items[0]!.id,
      );
    });

    it("F09a: POST /jobs/:id/cancel on CREATED job -> CANCELLED; on terminal -> no-op note", async () => {
      const c = await running!.app.inject({
        method: "POST",
        url: "/api/v1/notebooks/from-text",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ text: "Cancel me quickly." }),
      });
      const jobId = (c.json() as { jobId: string }).jobId;

      const res = await running!.app.inject({
        method: "POST",
        url: `/api/v1/jobs/${jobId}/cancel`,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { ok: boolean; cancelled: boolean; status: string };
      expect(body.ok).toBe(true);
      expect(body.cancelled).toBe(true);
      expect(body.status).toBe("CANCELLED");

      const job = running!.ctx.jobs.get(jobId);
      expect(job!.status).toBe("CANCELLED");

      // Terminal no-op: cancelling again reports "already terminal".
      const again = await running!.app.inject({
        method: "POST",
        url: `/api/v1/jobs/${jobId}/cancel`,
      });
      expect(again.statusCode).toBe(200);
      expect((again.json() as { cancelled: boolean }).cancelled).toBe(false);
      expect((again.json() as { note: string }).note).toBe("already terminal");
    });

    it("F09b: POST /jobs/:id/cancel on RUNNING job -> CANCEL_REQUESTED, runner finalizes CANCELLED", async () => {
      // A real provider run that is slow enough to be mid-RUNNING.
      (running!.ctx.provider as { delayMs?: number }).delayMs = 4000;

      const c = await running!.app.inject({
        method: "POST",
        url: "/api/v1/notebooks/from-text",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ text: "Cancel me while running." }),
      });
      const jobId = (c.json() as { jobId: string }).jobId;

      // Wait until the runner has driven the job to RUNNING (real state
      // machine — the same path an external client observes over HTTP).
      const t0 = Date.now();
      for (;;) {
        const j = running!.ctx.jobs.get(jobId);
        if (j?.status === "RUNNING") break;
        if (Date.now() - t0 > 15_000) throw new Error(`job stuck at ${j?.status}`);
        await new Promise((r) => setTimeout(r, 50));
      }

      const res = await running!.app.inject({
        method: "POST",
        url: `/api/v1/jobs/${jobId}/cancel`,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { ok: boolean; cancelled: boolean; status: string };
      expect(body.ok).toBe(true);
      expect(body.cancelled).toBe(true);
      expect(body.status).toBe("CANCEL_REQUESTED");

      // The runner finalizes the abort (CANCEL_REQUESTED -> CANCELLED).
      const final = await pollToTerminal(running!.app, jobId);
      expect(final.status).toBe("CANCELLED");
    }, 30_000);

    it("F10: POST /jobs/:id/requeue on NEEDS_ATTENTION -> QUEUED; 409 invalid_state_transition otherwise", async () => {
      const c = await running!.app.inject({
        method: "POST",
        url: "/api/v1/notebooks/from-text",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ text: "Requeue me." }),
      });
      const jobId = (c.json() as { jobId: string }).jobId;

      // 409 while CREATED (not NEEDS_ATTENTION).
      const bad = await running!.app.inject({
        method: "POST",
        url: `/api/v1/jobs/${jobId}/requeue`,
      });
      expect(bad.statusCode).toBe(409);
      expect((bad.json() as { error: { code: string } }).error.code).toBe(ApiCodes.invalidState);

      // Drive the job through the legal chain to RUNNING, then to
      // NEEDS_ATTENTION (the state the runner lands on ambiguous outcomes).
      running!.ctx.jobs.setStatus(jobId, "VALIDATING");
      running!.ctx.jobs.setStatus(jobId, "QUEUED");
      running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_ACCOUNT");
      running!.ctx.jobs.setStatus(jobId, "WAITING_FOR_PROXY");
      running!.ctx.jobs.setStatus(jobId, "RUNNING");
      running!.ctx.jobs.setStatus(jobId, "NEEDS_ATTENTION");
      const ok = await running!.app.inject({
        method: "POST",
        url: `/api/v1/jobs/${jobId}/requeue`,
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json() as { ok: boolean; status: string }).toEqual({
        ok: true,
        status: "QUEUED",
      });

      const job = running!.ctx.jobs.get(jobId);
      expect(job!.status).toBe("QUEUED");
    }, 30_000);

    it("F11: GET /jobs/:nonexistent -> 404 with the documented error envelope", async () => {
      const res = await running!.app.inject({ method: "GET", url: "/api/v1/jobs/nonexistent_j" });
      expect(res.statusCode).toBe(404);
      const body = res.json() as { error: { code: string; message: string } };
      expect(body.error.code).toBe(ApiCodes.notFound);
      expect(typeof body.error.message).toBe("string");
      expect(body.error.message).toBeTruthy();

      // Validation error envelope on the same shape (empty text).
      const bad = await running!.app.inject({
        method: "POST",
        url: "/api/v1/notebooks/from-text",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ text: "" }),
      });
      expect(bad.statusCode).toBe(400);
      expect((bad.json() as { error: { code: string } }).error.code).toBe(ApiCodes.validation);
    });
  });

  // --- 12. Accounts CRUD ---------------------------------------------------
  describe("accounts CRUD (F12)", () => {
    beforeEach(async () => {
      running = await startApp({});
    });

    it("GET/POST/PATCH/DELETE /api/v1/accounts round-trip; 404 envelope after delete", async () => {
      const { app, ctx } = running!;

      const created = await app.inject({
        method: "POST",
        url: "/api/v1/accounts",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ label: "ext-account", displayEmail: "ext@example.com" }),
      });
      expect(created.statusCode).toBe(201);
      const acc = created.json() as { id: string; status: string };
      expect(acc.id).toMatch(/^acc_/);
      // Created accounts start in the "unknown" state (no session yet).
      expect(acc.status).toBe("UNKNOWN");

      const listed = await app.inject({ method: "GET", url: "/api/v1/accounts" });
      expect(listed.statusCode).toBe(200);
      expect((listed.json() as { id: string }[]).some((a) => a.id === acc.id)).toBe(true);

      const fetched = await app.inject({ method: "GET", url: `/api/v1/accounts/${acc.id}` });
      expect(fetched.statusCode).toBe(200);
      expect((fetched.json() as { id: string }).id).toBe(acc.id);

      const patched = await app.inject({
        method: "PATCH",
        url: `/api/v1/accounts/${acc.id}`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ status: "ACTIVE", enabled: true }),
      });
      expect(patched.statusCode).toBe(200);
      expect((patched.json() as { status: string }).status).toBe("ACTIVE");

      const del = await app.inject({ method: "DELETE", url: `/api/v1/accounts/${acc.id}` });
      expect(del.statusCode).toBe(204);

      const gone = await app.inject({ method: "GET", url: `/api/v1/accounts/${acc.id}` });
      expect(gone.statusCode).toBe(404);
      expect((gone.json() as { error: { code: string } }).error.code).toBe(ApiCodes.notFound);

      // The deleted account must be gone from the repo too.
      expect(ctx.accounts.get(acc.id)).toBeNull();
    });

    it("POST /accounts with empty label -> 400 validation_error", async () => {
      const res = await running!.app.inject({
        method: "POST",
        url: "/api/v1/accounts",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ label: "" }),
      });
      expect(res.statusCode).toBe(400);
      expect((res.json() as { error: { code: string } }).error.code).toBe(ApiCodes.validation);
    });
  });

  // --- 13. Proxies CRUD -----------------------------------------------------
  describe("proxies CRUD (F13)", () => {
    beforeEach(async () => {
      running = await startApp({});
    });

    it("POST (uri) -> 201 masked node; GET list/get; PATCH; DELETE -> 204; 404 after", async () => {
      const { app, ctx } = running!;
      const uuid = "11111111-2222-3333-4444-555555555555";

      const created = await app.inject({
        method: "POST",
        url: "/api/v1/proxies",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({
          uri: `vless://${uuid}@203.0.113.9:443?encryption=none&security=none&sni=example.com&type=tcp`,
          priority: 10,
        }),
      });
      expect(created.statusCode).toBe(201);
      const body = created.json() as { node: { id: string; name: string } };
      expect(body.node.id).toMatch(/^node_/);
      const nodeId = body.node.id;

      // Secret masking: the raw UUID is never echoed in node responses.
      const listed = await app.inject({ method: "GET", url: "/api/v1/proxies" });
      expect(listed.statusCode).toBe(200);
      const nodes = listed.json() as Array<Record<string, unknown>>;
      expect(nodes.some((n) => n.id === nodeId)).toBe(true);
      expect(JSON.stringify(nodes)).not.toContain(uuid);

      const fetched = await app.inject({ method: "GET", url: `/api/v1/proxies/${nodeId}` });
      expect(fetched.statusCode).toBe(200);
      const fb = fetched.json() as { node: { id: string }; health: unknown };
      expect(fb.node.id).toBe(nodeId);
      expect("health" in fb).toBe(true);

      // PATCH: rename.
      const patched = await app.inject({
        method: "PATCH",
        url: `/api/v1/proxies/${nodeId}`,
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "renamed-node" }),
      });
      expect(patched.statusCode).toBe(200);
      expect((patched.json() as { config: { name: string } }).config.name).toBe("renamed-node");

      // DELETE -> 204; the vaulted secret is removed (single referencing node).
      const del = await app.inject({ method: "DELETE", url: `/api/v1/proxies/${nodeId}` });
      expect(del.statusCode).toBe(204);
      expect(ctx.proxies.get(nodeId)).toBeNull();

      const gone = await app.inject({ method: "GET", url: `/api/v1/proxies/${nodeId}` });
      expect(gone.statusCode).toBe(404);
      expect((gone.json() as { error: { code: string } }).error.code).toBe(ApiCodes.notFound);
    });

    it("POST /proxies with invalid URI -> 400 validation_error", async () => {
      const res = await running!.app.inject({
        method: "POST",
        url: "/api/v1/proxies",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ uri: "not-a-vless-uri" }),
      });
      expect(res.statusCode).toBe(400);
      expect((res.json() as { error: { code: string } }).error.code).toBe(ApiCodes.validation);
    });
  });

  // --- 14. Settings ---------------------------------------------------------
  describe("settings (F14)", () => {
    beforeEach(async () => {
      running = await startApp({});
    });

    it("GET /settings -> defaults + writableKeys; PUT /settings -> updated; persisted on re-GET", async () => {
      const { app } = running!;

      const initial = await app.inject({ method: "GET", url: "/api/v1/settings" });
      expect(initial.statusCode).toBe(200);
      const ig = initial.json() as {
        settings: { jobsMaxAttemptsDefault: number; jobsMaxPromptChars: number };
        writableKeys: string[];
      };
      expect(ig.settings.jobsMaxAttemptsDefault).toBe(3);
      expect(ig.settings.jobsMaxPromptChars).toBe(20000);
      expect(ig.writableKeys).toEqual(["jobsMaxAttemptsDefault", "jobsMaxPromptChars"]);

      const put = await app.inject({
        method: "PUT",
        url: "/api/v1/settings",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ jobsMaxAttemptsDefault: 5 }),
      });
      expect(put.statusCode).toBe(200);
      expect(put.json()).toEqual({ ok: true, updated: ["jobsMaxAttemptsDefault"] });

      const after = await app.inject({ method: "GET", url: "/api/v1/settings" });
      expect(
        (after.json() as { settings: { jobsMaxAttemptsDefault: number } }).settings
          .jobsMaxAttemptsDefault,
      ).toBe(5);
    });

    it("PUT /settings with no fields -> 400; out-of-range value -> 400 validation_error", async () => {
      const { app } = running!;
      const empty = await app.inject({
        method: "PUT",
        url: "/api/v1/settings",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({}),
      });
      expect(empty.statusCode).toBe(400);
      expect((empty.json() as { error: { code: string } }).error.code).toBe(ApiCodes.validation);

      const oob = await app.inject({
        method: "PUT",
        url: "/api/v1/settings",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ jobsMaxAttemptsDefault: 99 }),
      });
      expect(oob.statusCode).toBe(400);
      expect((oob.json() as { error: { code: string } }).error.code).toBe(ApiCodes.validation);
    });
  });

  // --- 15. Templates ---------------------------------------------------------
  // NOTE (M10-E): D-M03-1 found this endpoint missing when M03 ran (2026-11-26).
  // M09 (merged 2026-11-27) implemented `GET /api/v1/templates` (T1-T4 catalog,
  // ADR-002 decision 4), so the 404 expectation is superseded. The drift finding
  // is closed by M09; these assertions now verify the implemented contract.
  describe("templates (F15) — D-M03-1 closed by M09", () => {
    beforeEach(async () => {
      running = await startApp({});
    });

    it("GET /api/v1/templates -> 200 with seeded catalog (T1-T4)", async () => {
      const res = await running!.app.inject({ method: "GET", url: "/api/v1/templates" });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        templates: Array<{ id: string; version: number; available: boolean }>;
      };
      expect(Array.isArray(body.templates)).toBe(true);
      expect(body.templates.length).toBeGreaterThanOrEqual(4);
      const ids = body.templates.map((t) => t.id);
      expect(ids).toContain("t1_deep_dive");
      for (const t of body.templates) {
        expect(t.version).toBeGreaterThanOrEqual(1);
        expect(typeof t.available).toBe("boolean");
      }
    });

    it("POST /api/v1/templates -> 404 (read-only catalog; no write surface)", async () => {
      const res = await running!.app.inject({
        method: "POST",
        url: "/api/v1/templates",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "tpl", prompt: "p" }),
      });
      expect(res.statusCode).toBe(404);
      expect((res.json() as { error: { code: string } }).error.code).toBe(ApiCodes.notFound);
    });
  });
});
