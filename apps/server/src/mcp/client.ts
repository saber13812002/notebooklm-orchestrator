/**
 * M07 — NLO MCP client (Streamable-HTTP profile, request/response only).
 *
 * A minimal, dependency-free client for the NLO MCP server (`POST /mcp`).
 * It is the canonical integration path for external consumers (the current
 * frontend, internal systems, third-party applications, automation tools)
 * AND the test harness for the server itself (see test/mcp.test.ts).
 *
 * Non-negotiables (mirrors the server):
 *  - auth: `Authorization: Bearer nlo_...` (the same token a REST client uses)
 *  - errors: transport-level failures (401/403/429/404/400) are THROWN as
 *    McpTransportError with the NLO error envelope parsed from the body;
 *    tool-level failures are returned as ToolResult with isError: true.
 *  - no secret material in any returned value (the server guarantees this;
 *    the client does no redaction of its own — it trusts the envelope).
 */
import {
  MCP_PROTOCOL_VERSION,
  type InitializeResult,
  type ToolDefinition,
  type ToolResult,
} from "./protocol.js";

export interface McpClientOptions {
  /** Base URL of the NLO server, e.g. "http://127.0.0.1:4870" (no trailing slash). */
  baseUrl: string;
  /** The NLO API token (nlo_...). Required for every tool call. */
  token: string;
  /** Per-request timeout in ms. Default 30 000. */
  timeoutMs?: number;
  /** Override fetch (for tests). Default: global fetch. */
  fetchImpl?: typeof fetch;
}

export class McpTransportError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string,
    public readonly correlationId: string | null,
  ) {
    super(message);
    this.name = "McpTransportError";
  }
}

export class McpToolError extends Error {
  constructor(
    public readonly tool: string,
    public readonly code: string,
    message: string,
  ) {
    super(`[${tool}] ${code}: ${message}`);
    this.name = "McpToolError";
  }
}

interface NloErrorBody {
  error?: { code?: string; message?: string };
}

function parseErrorBody(raw: string, status: number): { code: string; message: string } {
  try {
    const j = JSON.parse(raw) as NloErrorBody;
    if (j.error && typeof j.error === "object") {
      return {
        code: typeof j.error.code === "string" ? j.error.code : "internal_error",
        message:
          typeof j.error.message === "string" ? j.error.message : `HTTP ${status} from NLO MCP`,
      };
    }
  } catch {
    // non-JSON body — fall through
  }
  return { code: "internal_error", message: `HTTP ${status} from NLO MCP (non-JSON body)` };
}

interface RpcEnvelope {
  jsonrpc: string;
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export class McpClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private rpcId = 0;

  constructor(opts: McpClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.token = opts.token;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** The MCP endpoint URL. Exposed for diagnostics / manual curl. */
  endpoint(): string {
    return `${this.baseUrl}/mcp`;
  }

  /**
   * The MCP handshake: `initialize` + `notifications/initialized`.
   * Returns the server's negotiation result (protocolVersion, serverInfo,
   * capabilities, instructions).
   */
  async initialize(): Promise<InitializeResult> {
    const res = await this.rpc("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      clientInfo: { name: "nlo-mcp-client", version: "1.0.0" },
      capabilities: {},
    });
    // notification — fire and forget (202 expected, no body consumed)
    void this.notify("notifications/initialized");
    return res as InitializeResult;
  }

  /** List all tools (name, description, inputSchema). */
  async listTools(): Promise<ToolDefinition[]> {
    const res = await this.rpc("tools/list", {});
    return (res as { tools: ToolDefinition[] }).tools;
  }

  /**
   * Call a tool by name. On tool-level failure the result has isError: true
   * and the text content carries the NLO error envelope ({error:{code,message}}).
   */
  async callTool(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    const res = await this.rpc("tools/call", { name, arguments: args });
    return res as ToolResult;
  }

  /**
   * Convenience: call a tool and parse the first text block as JSON.
   * Throws McpToolError if the result is marked isError.
   */
  async callToolJson<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<T> {
    const result = await this.callTool(name, args);
    if (result.isError) {
      const text = result.content[0]?.text ?? "{}";
      let code = "tool_error";
      let message = text;
      try {
        const j = JSON.parse(text) as { error?: { code?: string; message?: string } };
        if (j.error) {
          code = j.error.code ?? "tool_error";
          message = j.error.message ?? text;
        }
      } catch {
        // not JSON — keep raw text as message
      }
      throw new McpToolError(name, code, message);
    }
    const text = result.content[0]?.text ?? "";
    return JSON.parse(text) as T;
  }

  private nextId(): number {
    this.rpcId += 1;
    return this.rpcId;
  }

  private headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.token}`,
      "content-type": "application/json",
      accept: "application/json",
    };
  }

  private async raw(method: string, params: Record<string, unknown> | null): Promise<unknown> {
    const id = this.nextId();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/mcp`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? {} }),
        signal: controller.signal,
      });
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        throw new McpTransportError(
          0,
          "timeout",
          `MCP request timed out after ${this.timeoutMs}ms`,
          null,
        );
      }
      throw new McpTransportError(
        0,
        "network_error",
        e instanceof Error ? e.message : String(e),
        null,
      );
    } finally {
      clearTimeout(timer);
    }

    const correlationId = res.headers.get("x-correlation-id");
    const text = await res.text();

    if (!res.ok) {
      const { code, message } = parseErrorBody(text, res.status);
      throw new McpTransportError(res.status, code, message, correlationId);
    }

    // 202 for notifications — no body to parse
    if (res.status === 202) return null;

    const rpc = JSON.parse(text) as RpcEnvelope;
    if (rpc.error) {
      // JSON-RPC-level error (method not found, invalid params, etc.)
      throw new McpTransportError(
        res.status,
        `rpc_${rpc.error.code}`,
        rpc.error.message,
        correlationId,
      );
    }
    return rpc.result ?? null;
  }

  private rpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    return this.raw(method, params);
  }

  private async notify(method: string): Promise<void> {
    // notification: no id → server acks 202, no body
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      await this.fetchImpl(`${this.baseUrl}/mcp`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ jsonrpc: "2.0", method }),
        signal: controller.signal,
      });
    } catch {
      // notifications are best-effort; a failed notification must not break the client
    } finally {
      clearTimeout(timer);
    }
  }
}
