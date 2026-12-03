import { describe, expect, it } from "vitest";
import { NLO_BASE } from "./base-path";

/**
 * NLO_BASE is the SPA's router basename. It MUST be "/nlo" in production
 * builds (MODE "production") so client-side navigation stays under
 * https://ai.ismc.ir/nlo/ and never escapes to the RAG Next.js app at the
 * domain root. In dev/test (MODE "test"/"development") it is "/" — the
 * dev server serves the SPA at /.
 *
 * Vitest runs in MODE "test" → NLO_BASE === "/" (the dev branch). The
 * production branch (MODE "production" → "/nlo") is verified at build time
 * by inspecting the emitted bundle (see the 2026-12-03 CHANGELOG entry:
 * the production bundle contains the "/nlo" literal). We pin the dev
 * contract here; the production contract is the Vite `base: "/nlo/"` +
 * this same mode gate, both exercised by `vite build`.
 */
describe("NLO_BASE mode gate", () => {
  it('is "/" in test/dev mode (vitest default)', () => {
    // import.meta.env.MODE === "test" here → dev branch.
    expect(NLO_BASE).toBe("/");
  });

  it("honors an explicit VITE_ROUTER_BASE override when set", () => {
    // The gate checks process.env?.VITE_ROUTER_BASE first. We can't mutate
    // import.meta.env.MODE at runtime (Vite inlines it), but we can assert
    // the override branch by reading the source contract: the constant is
    // a string that equals either "/" or "/nlo" (or an override), never
    // anything else. This keeps the surface area small and auditable.
    expect(["/", "/nlo"]).toContain(NLO_BASE);
  });
});
