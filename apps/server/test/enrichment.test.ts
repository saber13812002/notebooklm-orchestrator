import { afterEach, describe, expect, it, vi } from "vitest";
import { makeAppContext } from "./helpers.js";
import { enrichMetadata } from "../src/domain/enrichment.js";
import type { AppContext } from "../src/app-context.js";
import type { InternalLlmClient, LlmRequestOptions, LlmResult } from "../src/internal-llm.js";

afterEach(() => vi.restoreAllMocks());

function mockLlm(response: LlmResult<unknown>): InternalLlmClient {
  return {
    request: vi.fn().mockResolvedValue(response),
    listModels: vi.fn().mockResolvedValue({ ok: false, code: "llm_unreachable", message: "mock" }),
  };
}

function patchCtx(ctx: AppContext, llm: InternalLlmClient, enabled = true): AppContext {
  return {
    ...ctx,
    config: { ...ctx.config, llmEnrichmentEnabled: enabled },
    llm,
  };
}

describe("B-P3-3: enrichMetadata (unit)", () => {
  it("returns null when llmEnrichmentEnabled is false (config gate)", async () => {
    const base = await makeAppContext({ NLO_LLM_ENRICHMENT: "false" });
    try {
      const llm = mockLlm({
        ok: true,
        status: 200,
        data: { choices: [{ message: { content: '{"summary":"s"}' } }] },
      });
      const ctx = patchCtx(base, llm, false);
      const result = await enrichMetadata(ctx, "some text");
      expect(result).toBeNull();
      // The LLM should never have been called.
      expect(llm.request).not.toHaveBeenCalled();
    } finally {
      await base.close();
    }
  });

  it("returns enrichment when the LLM returns valid JSON", async () => {
    const base = await makeAppContext({});
    try {
      const llm = mockLlm({
        ok: true,
        status: 200,
        data: {
          choices: [
            {
              message: {
                content:
                  '{"summary":"A test summary","topics":["AI","ML"],"language":"en","suggestedTitle":"Test Doc","entityConfidence":0.9}',
              },
            },
          ],
        },
      });
      const ctx = patchCtx(base, llm, true);
      const result = await enrichMetadata(ctx, "Some source text about AI and ML.");
      expect(result).not.toBeNull();
      expect(result!.schemaVersion).toBe(1);
      expect(result!.summary).toBe("A test summary");
      expect(result!.topics).toEqual(["AI", "ML"]);
      expect(result!.language).toBe("en");
      expect(result!.suggestedTitle).toBe("Test Doc");
      expect(result!.entityConfidence).toBe(0.9);
    } finally {
      await base.close();
    }
  });

  it("handles markdown code fences in the LLM response", async () => {
    const base = await makeAppContext({});
    try {
      const llm = mockLlm({
        ok: true,
        status: 200,
        data: {
          choices: [
            {
              message: {
                content:
                  '```\n{"summary":"Fenced","topics":[],"language":null,"suggestedTitle":"Fenced","entityConfidence":0.5}\n```',
              },
            },
          ],
        },
      });
      const ctx = patchCtx(base, llm, true);
      const result = await enrichMetadata(ctx, "text");
      expect(result).not.toBeNull();
      expect(result!.summary).toBe("Fenced");
    } finally {
      await base.close();
    }
  });

  it("returns null when the LLM is unreachable", async () => {
    const base = await makeAppContext({});
    try {
      const llm = mockLlm({
        ok: false,
        code: "llm_unreachable",
        message: "internal LLM proxy is unreachable",
      });
      const ctx = patchCtx(base, llm, true);
      const result = await enrichMetadata(ctx, "text");
      expect(result).toBeNull();
    } finally {
      await base.close();
    }
  });

  it("returns null when the LLM returns an HTTP error", async () => {
    const base = await makeAppContext({});
    try {
      const llm = mockLlm({
        ok: false,
        code: "llm_error",
        status: 500,
        message: "internal LLM proxy responded 500",
      });
      const ctx = patchCtx(base, llm, true);
      const result = await enrichMetadata(ctx, "text");
      expect(result).toBeNull();
    } finally {
      await base.close();
    }
  });

  it("returns null when the LLM response is not valid JSON", async () => {
    const base = await makeAppContext({});
    try {
      const llm = mockLlm({
        ok: true,
        status: 200,
        data: { choices: [{ message: { content: "I cannot produce JSON" } }] },
      });
      const ctx = patchCtx(base, llm, true);
      const result = await enrichMetadata(ctx, "text");
      expect(result).toBeNull();
    } finally {
      await base.close();
    }
  });

  it("returns null when the JSON fails zod validation (missing fields)", async () => {
    const base = await makeAppContext({});
    try {
      const llm = mockLlm({
        ok: true,
        status: 200,
        data: {
          choices: [{ message: { content: '{"summary":"only summary"}' } }],
        },
      });
      const ctx = patchCtx(base, llm, true);
      const result = await enrichMetadata(ctx, "text");
      expect(result).toBeNull();
    } finally {
      await base.close();
    }
  });

  it("returns null when the LLM response has no choices", async () => {
    const base = await makeAppContext({});
    try {
      const llm = mockLlm({
        ok: true,
        status: 200,
        data: { choices: [] },
      });
      const ctx = patchCtx(base, llm, true);
      const result = await enrichMetadata(ctx, "text");
      expect(result).toBeNull();
    } finally {
      await base.close();
    }
  });

  it("wraps the source text in <<<SOURCE>>> delimiters in the prompt", async () => {
    const base = await makeAppContext({});
    try {
      const llm = mockLlm({
        ok: true,
        status: 200,
        data: {
          choices: [
            {
              message: {
                content:
                  '{"summary":"s","topics":[],"language":null,"suggestedTitle":"t","entityConfidence":0.5}',
              },
            },
          ],
        },
      });
      const ctx = patchCtx(base, llm, true);
      const secretText = "UNIQUE_SECRET_MARKER_12345";
      await enrichMetadata(ctx, secretText);
      expect(llm.request).toHaveBeenCalledOnce();
      const call = (llm.request as ReturnType<typeof vi.fn>).mock.calls[0]![0] as LlmRequestOptions;
      const body = call.body as { messages: { content: string }[] };
      const prompt = body.messages[0]!.content;
      expect(prompt).toContain("<<<SOURCE>>>");
      expect(prompt).toContain("<<<END SOURCE>>>");
      expect(prompt).toContain(secretText);
    } finally {
      await base.close();
    }
  });
});
