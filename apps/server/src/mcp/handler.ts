/**
 * M07 — NLO MCP server: JSON-RPC 2.0 handler.
 *
 * `handleMcpRequest` is transport-agnostic (takes the raw body + headers) so
 * it is unit-testable without HTTP; `registerMcpRoutes` wires it to the
 * Streamable-HTTP profile on the existing loopback Fastify app:
 *
 *   POST /mcp       — JSON-RPC 2.0 request/response (the primary surface)
 *   GET  /mcp       — 405 (server does not open a server→client stream)
 *   DELETE /mcp     — 405 (no server-managed sessions)
 *
 * Auth/reuse contract (same as /api/v1, no new mechanism):
 *  - `Authorization: Bearer nlo_...` resolved via ctx.apiTokens.resolve
 *  - when config.apiAuthEnforced, a valid token is REQUIRED (no exemptions)
 *  - per-tool scope from the registry (admin implies all)
 *  - per-token rate limiting (the SAME shared limiter instance)
 *  - redacted audit rows: action `mcp_<tool>`, `via: mcp`, tool + status
 *  - correlation id: generated or echoed from x-correlation-id
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { ApiError, ApiCodes, redactDeep } from "@nlo/shared";
import type { AppContext } from "../app-context.js";
import type { ApiTokenRow } from "../domain/api-tokens.repo.js";
import { rateLimiter } from "../api/v1.js";
import {
  MCP_INSTRUCTIONS,
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_INFO,
  RpcError,
  type InitializeParams,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type ToolResult,
} from "./protocol.js";
import { buildMcpToolRegistry, type McpToolRegistry } from "./tools.js";

const SERVER_INSTRUCTIONS = MCP_INSTRUCTIONS;

function correlationIdFrom(headers: Record<string, unknown>): string {
  const incoming = headers["x-correlation-id"];
  const v = Array.isArray(incoming)
    ? (incoming[0] as string | undefined)
    : (incoming as string | undefined);
  if (typeof v === "string" && v.length > 0 && v.length <= 128) return v;
  return `cr_${randomUUID().replace(/-/g, "")}`;
}

function hasScope(token: ApiTokenRow, scope: string): boolean {
  if (token.scopes.includes("admin")) return true;
  return token.scopes.includes(scope);
}

export interface McpRouteDeps {
  app: FastifyInstance;
  ctx: AppContext;
  registry?: McpToolRegistry;
}

/** Register the MCP endpoint on the app (called from buildApp). */
export function registerMcpRoutes({ app, ctx, registry }: McpRouteDeps): void {
  const tools = registry ?? buildMcpToolRegistry();

  app.post("/mcp", async (req: FastifyRequest, reply: FastifyReply) => {
    const out = await handleMcpRequest({
      body: req.body,
      headers: req.headers,
      ctx,
      tools,
      correlationId: correlationIdFrom(req.headers),
      audit: (action, status, detail) => {
        try {
          const ip = (req.headers["x-forwarded-for"] as string | undefined) ?? req.ip ?? null;
          const token = (req as unknown as { apiToken?: ApiTokenRow | null }).apiToken ?? null;
          ctx.apiTokens.audit({
            tokenId: token?.id ?? null,
            tokenName: token?.name ?? null,
            action,
            method: "POST",
            path: "/mcp",
            status,
            detail,
            ip,
          });
        } catch {
          // audit must never break the request path
        }
      },
    });
    reply.header("x-correlation-id", out.correlationId);
    return reply.code(out.status).send(out.body);
  });

  // The Streamable-HTTP profile also defines GET (server→client stream) and
  // DELETE (session termination). NLO's MCP endpoint is request/response
  // only — sessions are stateless — so both are answered with 405 + a JSON
  // error body (honest, discoverable, no half-implemented surface).
  const notAllowed = (reply: FastifyReply) =>
    reply.code(405).send({
      error: {
        code: ApiCodes.invalidState,
        message: "method not allowed — NLO MCP is request/response only (POST /mcp)",
      },
    });
  app.get("/mcp", async (_req, reply) => notAllowed(reply));
  app.delete("/mcp", async (_req, reply) => notAllowed(reply));
}

// --- transport-agnostic core -------------------------------------------------

export interface McpRequestInput {
  body: unknown;
  headers: Record<string, unknown>;
  ctx: AppContext;
  tools: McpToolRegistry;
  correlationId: string;
  audit(action: string, status: number, detail: string | null): void;
}

export interface McpRequestOutput {
  status: number;
  body: JsonRpcResponse | { error: { code: string; message: string } };
  correlationId: string;
}

/**
 * The whole MCP request lifecycle: auth → rate limit → method dispatch →
 * scope → tool execution → error mapping. Returns the HTTP status + body so
 * the transport layer (Fastify route or a test) stays thin.
 */
export async function handleMcpRequest(input: McpRequestInput): Promise<McpRequestOutput> {
  const { body, headers, ctx, tools, correlationId, audit } = input;

  const respond = (
    status: number,
    out: JsonRpcResponse | { error: { code: string; message: string } },
  ): McpRequestOutput => ({ status, body: out, correlationId });

  // --- parse (JSON-RPC 2.0) -------------------------------------------------
  let rpc: JsonRpcRequest;
  try {
    rpc = body as JsonRpcRequest;
    if (typeof rpc !== "object" || rpc === null) throw new Error("not an object");
  } catch {
    audit("mcp_parse_error", 400, "unparseable_body");
    return respond(400, {
      jsonrpc: "2.0",
      id: null,
      error: { code: RpcError.parseError, message: "Parse error" },
    });
  }
  if (rpc.jsonrpc !== "2.0") {
    audit("mcp_invalid_request", 400, "bad_jsonrpc");
    return respond(400, {
      jsonrpc: "2.0",
      id: rpc.id ?? null,
      error: { code: RpcError.invalidRequest, message: "Invalid Request: jsonrpc must be 2.0" },
    });
  }
  const rpcId: number | string | null =
    typeof rpc.id === "number" || typeof rpc.id === "string" ? rpc.id : null;
  const method = typeof rpc.method === "string" ? rpc.method : "";
  const params =
    rpc.params && typeof rpc.params === "object" ? (rpc.params as Record<string, unknown>) : null;

  const methodNotFound = (): JsonRpcResponse => ({
    jsonrpc: "2.0",
    id: rpcId,
    error: { code: RpcError.methodNotFound, message: `Method not found: ${method}` },
  });

  // --- auth (before anything else; notifications included) -------------------
  const raw = bearerTokenFromHeaders(headers);
  let token: ApiTokenRow | null = null;
  if (raw) {
    token = ctx.apiTokens.resolve(raw);
    if (!token && ctx.config.apiAuthEnforced) {
      audit("auth_failed", 401, "invalid_or_revoked_token");
      return respond(401, {
        error: { code: ApiCodes.unauthorized, message: "invalid or revoked API token" },
      });
    }
  }
  if (ctx.config.apiAuthEnforced && !token) {
    audit("auth_required", 401, "token_required");
    return respond(401, {
      error: { code: ApiCodes.unauthorized, message: "API token required" },
    });
  }

  // Notifications (no id): ack with 202 and no body; still audited.
  const isNotification = rpcId === null;
  if (isNotification) {
    // initialized / cancellation / etc. — nothing to do; audit for trace.
    audit(`mcp_notify_${method || "unknown"}`, 202, null);
    return { status: 202, body: { jsonrpc: "2.0", id: null, result: {} }, correlationId };
  }

  // --- dispatch ----------------------------------------------------------------
  if (method === "initialize") {
    const p = (params ?? {}) as InitializeParams;
    // Version negotiation: accept the client's version when known; otherwise
    // serve the server's (clients are expected to accept the fallback).
    const protocolVersion =
      typeof p.protocolVersion === "string" && p.protocolVersion.length > 0
        ? p.protocolVersion
        : MCP_PROTOCOL_VERSION;
    audit("mcp_initialize", 200, null);
    return respond(200, {
      jsonrpc: "2.0",
      id: rpcId,
      result: {
        protocolVersion,
        serverInfo: { name: MCP_SERVER_INFO.name, version: MCP_SERVER_INFO.version },
        capabilities: { tools: { listChanged: false } },
        instructions: SERVER_INSTRUCTIONS,
      },
    });
  }

  if (method === "ping") {
    audit("mcp_ping", 200, null);
    return respond(200, { jsonrpc: "2.0", id: rpcId, result: {} });
  }

  // Everything else requires a token (MCP has no loopback-exempt surface).
  if (!token) {
    audit("auth_required", 401, "token_required");
    return respond(401, {
      error: { code: ApiCodes.unauthorized, message: "API token required" },
    });
  }

  // Per-token rate limit (shared with the v1 REST surface).
  if (!rateLimiter.allow(token.id, ctx.config.apiRateLimitMax, ctx.config.apiRateLimitWindowMs)) {
    audit("rate_limited", 429, "mcp");
    return respond(429, {
      error: {
        code: ApiCodes.rateLimited,
        message: "token rate limit exceeded",
      },
    });
  }

  if (method === "tools/list") {
    audit("mcp_tools_list", 200, null);
    return respond(200, { jsonrpc: "2.0", id: rpcId, result: { tools: tools.list() } });
  }

  if (method === "tools/call") {
    const name = typeof params?.name === "string" ? params.name : "";
    const tool = tools.get(name);
    if (!tool) {
      audit("mcp_tool_not_found", 404, name || "unknown");
      return respond(404, methodNotFound());
    }
    if (!hasScope(token, tool.scope)) {
      audit("forbidden", 403, `mcp_missing_scope:${tool.scope}:${name}`);
      return respond(403, {
        error: { code: ApiCodes.forbidden, message: `token lacks scope: ${tool.scope}` },
      });
    }
    const args =
      params?.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};
    let result: ToolResult;
    try {
      result = await tool.run({ ctx, token }, args);
    } catch (err) {
      // Tool-level failure: an MCP tool result with isError + the NLO error
      // envelope (HTTP stays 200 — tool errors are results, not transport
      // errors; the client sees the structured code).
      const body = errApiEnvelope(err);
      audit(`mcp_${name}`, 200, `tool_error:${body.error.code}`);
      return respond(200, {
        jsonrpc: "2.0",
        id: rpcId,
        result: {
          content: [{ type: "text", text: JSON.stringify({ error: body.error }, null, 2) }],
          isError: true,
        },
      });
    }
    audit(`mcp_${name}`, 200, null);
    return respond(200, { jsonrpc: "2.0", id: rpcId, result });
  }

  audit("mcp_method_not_found", 404, method);
  return respond(404, methodNotFound());
}

function errApiEnvelope(err: unknown): { error: { code: string; message: string } } {
  if (err instanceof ApiError) {
    return {
      error: { code: err.code, message: redactDeep(err.message) },
    };
  }
  return {
    error: { code: "internal_error", message: "An unexpected error occurred." },
  };
}

function bearerTokenFromHeaders(headers: Record<string, unknown>): string | null {
  const h = headers.authorization;
  const v = Array.isArray(h) ? (h[0] as string | undefined) : (h as string | undefined);
  if (typeof v !== "string") return null;
  const m = v.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1]! : null;
}
