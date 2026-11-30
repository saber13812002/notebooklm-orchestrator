import { describe, expect, it } from "vitest";
import {
  BUNDLE_ITEM_TYPES,
  BUNDLE_PROMPTS,
  getBundlePrompt,
  type BundleItemType,
} from "../src/bundle-prompts.js";

describe("bundle-prompts", () => {
  it("exports exactly 5 item types", () => {
    expect(BUNDLE_ITEM_TYPES).toHaveLength(5);
    expect(BUNDLE_ITEM_TYPES).toEqual([
      "deep_dive",
      "audio_summary",
      "text_summary",
      "blog_post",
      "short_video",
    ]);
  });

  it("has a prompt entry for every item type", () => {
    for (const type of BUNDLE_ITEM_TYPES) {
      const entry = BUNDLE_PROMPTS[type];
      expect(entry).toBeDefined();
      expect(entry.type).toBe(type);
      expect(entry.description).toBeTruthy();
      expect(typeof entry.prompt).toBe("function");
    }
  });

  it("getBundlePrompt returns the prompt with content and language interpolated", () => {
    const p = getBundlePrompt("deep_dive", "quantum physics", "en");
    expect(p).toContain("quantum physics");
    expect(p).toContain("Language: en");
    expect(p).toContain("podcast-style deep dive");
  });

  it("getBundlePrompt works for each type", () => {
    const cases: [BundleItemType, string][] = [
      ["deep_dive", "Two hosts discussing"],
      ["audio_summary", "Single narrator"],
      ["text_summary", "key points, structure, and conclusions"],
      ["blog_post", "SEO-friendly"],
      ["short_video", "Hook, key points, call-to-action"],
    ];
    for (const [type, fragment] of cases) {
      const p = getBundlePrompt(type, "test content", "fa");
      expect(p).toContain(fragment);
      expect(p).toContain("test content");
      expect(p).toContain("Language: fa");
    }
  });

  it("getBundlePrompt throws for unknown type", () => {
    expect(() => getBundlePrompt("unknown_type", "x", "en")).toThrow("unknown bundle item type");
  });

  it("prompts are deterministic (same input -> same output)", () => {
    const a = getBundlePrompt("blog_post", "solar energy", "en");
    const b = getBundlePrompt("blog_post", "solar energy", "en");
    expect(a).toBe(b);
  });
});
