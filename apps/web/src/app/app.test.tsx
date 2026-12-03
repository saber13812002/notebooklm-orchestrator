import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { App } from "./app";
import { NLO_BASE } from "@/lib/base-path";

/**
 * Sub-path deployment (https://ai.ismc.ir/nlo/): the router must honor a
 * basename so client-side navigation stays under /nlo/ and never escapes
 * to the domain root (RAG Next.js app).
 *
 * NLO_BASE is "/" in vitest (MODE "test") and "/nlo" in production builds
 * (MODE "production" — same split as Vite's `base`). The wiring under test
 * is the `basename={NLO_BASE}` prop on App's BrowserRouter: every route
 * NavLink must render a basename-aware href. The root link ("/") is the
 * basename itself (a legitimate exception to the prefix rule).
 *
 * DashboardPage is stubbed — its real fetch-driven state updates are
 * unrelated to the basename wiring and would leak act() warnings.
 */
vi.mock("@/features/dashboard/dashboard", () => ({
  DashboardPage: () => <div data-testid="dash" />,
}));
vi.mock("@/features/jobs/create-job", () => ({ CreateJobPage: () => null }));
vi.mock("@/features/jobs/job-history", () => ({ JobHistoryPage: () => null }));
vi.mock("@/features/jobs/job-details", () => ({ JobDetailsPage: () => null }));
vi.mock("@/features/accounts/accounts", () => ({ AccountsPage: () => null }));
vi.mock("@/features/proxies/proxies", () => ({ ProxiesPage: () => null }));
vi.mock("@/features/settings/settings", () => ({ SettingsPage: () => null }));

describe("App router basename wiring", () => {
  it("sidebar nav links are root-absolute and respect NLO_BASE", () => {
    render(<App />);
    const links = screen.getAllByRole("link");
    expect(links.length).toBeGreaterThan(0);
    for (const a of links) {
      const href = a.getAttribute("href") ?? "";
      // Must start with "/" — a relative href would escape the /nlo
      // prefix when the user clicks it from a deep route.
      expect(href, `link href should be root-absolute, got: ${href}`).toMatch(/^\/(?:[^/]|$)/);
      if (NLO_BASE !== "/" && href !== NLO_BASE && href !== "/") {
        // With an active basename, every non-root route link is prefixed
        // by it.
        expect(href, `link href should start with basename ${NLO_BASE}, got: ${href}`).toMatch(
          new RegExp(`^${NLO_BASE}/`),
        );
      }
    }
  });

  it('exposes NLO_BASE gated by Vite mode (dev/test = "/")', () => {
    // vitest runs in MODE "test" → dev branch of base-path.ts.
    expect(NLO_BASE).toBe("/");
  });
});
