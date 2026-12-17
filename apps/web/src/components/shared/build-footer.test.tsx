import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { BuildFooter } from "./build-footer";

describe("BuildFooter", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders version and build time from inlined build info", () => {
    render(<BuildFooter />);
    const footer = screen.getByRole("region", { hidden: true });
    expect(footer).toBeTruthy();
    const text = footer.textContent ?? "";
    // In test (non-production) mode build-info falls back to "dev"/timestamp.
    expect(text).toContain("v");
    expect(text).toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it("shows server-reported version when /api/health answers", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ version: "9.9.9", builtAt: "2026-12-17T12:00:00.000Z" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<BuildFooter />);
    const footer = screen.getByRole("region", { hidden: true });
    await vi.waitFor(() => expect(footer.textContent).toContain("9.9.9"));
    // The URL is built as `${API_BASE}/api/health`; jsdom resolves the
    // document-relative path against its root (producing "//api/health"),
    // so assert on the trailing segment instead of the full string.
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url.endsWith("/api/health")).toBe(true);
  });
});
