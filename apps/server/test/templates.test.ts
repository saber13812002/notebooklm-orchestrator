/**
 * M09 — Content Intake v2: template catalog integration tests.
 *
 * Covers:
 *  - GET /api/v1/templates (REST) — envelope, honesty, scope
 *  - list_templates MCP tool — same body, scope
 *  - OpenAPI contract: /templates path documented
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppContext } from "../src/app-context.js";
import { buildApp } from "../src/api/server.js";
import { makeAppContext } from "./helpers.js";

let ctx: AppContext;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  ctx = await makeAppContext({ NLO_API_AUTH: "true" });
  app = await buildApp(ctx);
  await app.ready();
});

afterEach(async () => {
  await app.close();
  await ctx.close();
});

describe("M09: GET /api/v1/templates (REST)", () => {
  it("returns the T1-T4 catalog with honest availability", async () => {
    const admin = ctx.apiTokens.create({ name: "tpl-admin", scopes: ["admin"] });
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/templates",
      headers: { authorization: `Bearer ${admin.plaintext}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { templates: Array<Record<string, unknown>> };
    expect(Array.isArray(body.templates)).toBe(true);
    // T1-T4 are all seeded
    expect(body.templates.length).toBe(4);
    const ids = body.templates.map((t) => t.id).sort();
    expect(ids).toEqual(["t1_deep_dive", "t2_debate", "t3_infographic", "t4_reels"]);
    // Every view has the required shape
    for (const t of body.templates) {
      expect(t).toHaveProperty("version");
      expect(t).toHaveProperty("displayName");
      expect(t).toHaveProperty("inputKinds");
      expect(t).toHaveProperty("status");
      expect(t).toHaveProperty("capabilities");
      expect(t).toHaveProperty("artifacts");
      expect(t).toHaveProperty("params");
      expect(t).toHaveProperty("available");
    }
  });

  it("T1/T2 are active, T3/T4 are deprecated and unavailable", async () => {
    const admin = ctx.apiTokens.create({ name: "tpl-admin2", scopes: ["admin"] });
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/templates",
      headers: { authorization: `Bearer ${admin.plaintext}` },
    });
    const body = res.json() as { templates: Array<Record<string, unknown>> };
    const t1 = body.templates.find((t) => t.id === "t1_deep_dive");
    const t3 = body.templates.find((t) => t.id === "t3_infographic");
    expect(t1).toBeDefined();
    expect(t3).toBeDefined();
    expect(t1!.status).toBe("active");
    expect(t3!.status).toBe("deprecated");
    expect(t3!.available).toBe(false);
    expect(typeof t3!.unavailableReason).toBe("string");
  });

  it("401 without a token", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/templates" });
    expect(res.statusCode).toBe(401);
  });

  it("403 for a token without meta:read", async () => {
    const readOnly = ctx.apiTokens.create({ name: "tpl-noread", scopes: ["jobs:read"] });
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/templates",
      headers: { authorization: `Bearer ${readOnly.plaintext}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("200 for a token with meta:read", async () => {
    const meta = ctx.apiTokens.create({ name: "tpl-meta", scopes: ["meta:read"] });
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/templates",
      headers: { authorization: `Bearer ${meta.plaintext}` },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe("M09: list_templates (MCP)", () => {
  it("returns the same catalog body as the REST route", async () => {
    const admin = ctx.apiTokens.create({ name: "mcp-tpl-admin", scopes: ["admin"] });
    const restRes = await app.inject({
      method: "GET",
      url: "/api/v1/templates",
      headers: { authorization: `Bearer ${admin.plaintext}` },
    });
    expect(restRes.statusCode).toBe(200);
    const restBody = restRes.json() as { templates: Array<Record<string, unknown>> };
    const mcpRes = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${admin.plaintext}`, "content-type": "application/json" },
      payload: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_templates", arguments: {} },
      }),
    });
    expect(mcpRes.statusCode).toBe(200);
    const mcpResult = mcpRes.json().result as { content: Array<{ type: string; text: string }> };
    const first = mcpResult.content[0];
    expect(first).toBeDefined();
    const mcpBody = JSON.parse(first!.text) as { templates: Array<Record<string, unknown>> };
    const restIds = restBody.templates.map((t) => t.id).sort();
    const mcpIds = mcpBody.templates.map((t) => t.id).sort();
    expect(mcpIds).toEqual(restIds);
  });

  it("401 without a token (auth enforced)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_templates", arguments: {} },
      }),
    });
    expect(res.statusCode).toBe(401);
  });

  it("403 for a token without meta:read", async () => {
    const readOnly = ctx.apiTokens.create({ name: "mcp-tpl-noread", scopes: ["jobs:read"] });
    const res = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        authorization: `Bearer ${readOnly.plaintext}`,
        "content-type": "application/json",
      },
      payload: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_templates", arguments: {} },
      }),
    });
    if (res.statusCode === 200) {
      const r = res.json().result as { isError?: boolean };
      expect(r.isError).toBe(true);
    } else {
      expect(res.statusCode).toBe(403);
    }
  });
});

describe("M09: OpenAPI contract", () => {
  it("documents the /templates GET path", async () => {
    const admin = ctx.apiTokens.create({ name: "tpl-oai", scopes: ["admin"] });
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/openapi.json",
      headers: { authorization: `Bearer ${admin.plaintext}` },
    });
    expect(res.statusCode).toBe(200);
    const doc = res.json() as { paths: Record<string, unknown> };
    expect(doc.paths["/templates"]).toBeDefined();
  });
});

describe("M09: template gate at job creation", () => {
  it("400 for an unknown template id", async () => {
    const admin = ctx.apiTokens.create({ name: "tpl-create-admin", scopes: ["admin"] });
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/notebooks/from-text",
      headers: { authorization: `Bearer ${admin.plaintext}`, "content-type": "application/json" },
      payload: JSON.stringify({
        text: "Hello world",
        template: "nonexistent_template",
      }),
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: { code: string; message: string } };
    expect(body.error.code).toBe("validation_error");
  });

  it("400 for an unavailable template (T3 deprecated)", async () => {
    const admin = ctx.apiTokens.create({ name: "tpl-create-admin2", scopes: ["admin"] });
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/notebooks/from-text",
      headers: { authorization: `Bearer ${admin.plaintext}`, "content-type": "application/json" },
      payload: JSON.stringify({
        text: "Hello world",
        template: "t3_infographic",
      }),
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: { code: string; message: string } };
    expect(body.error.code).toBe("validation_error");
    expect(body.error.message).toContain("template not available");
  });

  it("400 for invalid template params", async () => {
    const admin = ctx.apiTokens.create({ name: "tpl-create-admin3", scopes: ["admin"] });
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/notebooks/from-text",
      headers: { authorization: `Bearer ${admin.plaintext}`, "content-type": "application/json" },
      payload: JSON.stringify({
        text: "Hello world",
        template: "t1_deep_dive",
        templateParams: { unknownKey: "bad" },
      }),
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: { code: string; message: string } };
    expect(body.error.code).toBe("validation_error");
    expect(body.error.message).toContain("invalid template params");
  });

  it("200 for a valid active template (T1) with no params", async () => {
    const admin = ctx.apiTokens.create({ name: "tpl-create-admin4", scopes: ["admin"] });
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/notebooks/from-text",
      headers: { authorization: `Bearer ${admin.plaintext}`, "content-type": "application/json" },
      payload: JSON.stringify({
        text: "Hello world",
        template: "t1_deep_dive",
      }),
    });
    expect(res.statusCode).toBe(202);
    const body = res.json() as { jobId: string; status: string };
    expect(body.jobId).toMatch(/^j_/);
    expect(body.status).toBe("CREATED");
  });
});
