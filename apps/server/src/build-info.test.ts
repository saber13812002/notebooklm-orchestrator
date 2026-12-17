import { describe, it, expect } from "vitest";
import { serverBuildInfo } from "./build-info.js";

describe("serverBuildInfo", () => {
  it("reports a semver version from the root package.json", () => {
    const info = serverBuildInfo();
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("reports a short commit SHA (7 hex chars) when a .git/deployed-commit is knowable", () => {
    const info = serverBuildInfo();
    expect(info.commit).toMatch(/^[0-9a-f]{0,7}$/);
    // In the repo checkout there is always at least a git HEAD.
    expect(info.commit.length).toBeGreaterThan(0);
  });
});
