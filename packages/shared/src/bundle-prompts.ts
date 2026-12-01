/**
 * Step 3c: Default prompts for bundle item types.
 *
 * Each bundle item type maps to a simple, language-aware prompt template.
 * The caller passes only `content` + `language`; the prompt is generated
 * deterministically. The `short_video` type is language-only by design —
 * no custom prompt is accepted.
 *
 * This module is provider-agnostic and unit-testable without the server.
 */

export const BUNDLE_ITEM_TYPES = [
  "deep_dive",
  "audio_summary",
  "text_summary",
  "blog_post",
  "short_video",
] as const;

export type BundleItemType = (typeof BUNDLE_ITEM_TYPES)[number];

export interface BundlePrompt {
  type: BundleItemType;
  prompt: (content: string, language: string) => string;
  description: string;
}

export const BUNDLE_PROMPTS: Record<BundleItemType, BundlePrompt> = {
  deep_dive: {
    type: "deep_dive",
    prompt: (content, language) =>
      `Create a detailed podcast-style deep dive conversation about: ${content}. Language: ${language}. Two hosts discussing, exploring, and explaining the topic in depth.`,
    description: "Podcast-style deep dive with two hosts",
  },
  audio_summary: {
    type: "audio_summary",
    prompt: (content, language) =>
      `Create a concise audio summary (3-5 minutes) of: ${content}. Language: ${language}. Single narrator, clear and informative.`,
    description: "Concise audio summary, single narrator",
  },
  text_summary: {
    type: "text_summary",
    prompt: (content, language) =>
      `Write a comprehensive text summary of: ${content}. Language: ${language}. Include key points, structure, and conclusions.`,
    description: "Comprehensive text summary",
  },
  blog_post: {
    type: "blog_post",
    prompt: (content, language) =>
      `Write an engaging blog post about: ${content}. Language: ${language}. Title, introduction, body sections, and conclusion. SEO-friendly.`,
    description: "SEO-friendly blog post",
  },
  short_video: {
    type: "short_video",
    prompt: (content, language) =>
      `Create a short video script (60-90 seconds) about: ${content}. Language: ${language}. Hook, key points, call-to-action. Energetic and concise.`,
    description: "Short video script (60-90s)",
  },
};

/**
 * Resolve the prompt string for a bundle item type.
 * Throws for unknown types (caller should validate against BUNDLE_ITEM_TYPES first).
 */
export function getBundlePrompt(type: string, content: string, language: string): string {
  const entry = BUNDLE_PROMPTS[type as BundleItemType];
  if (!entry) {
    throw new Error(`unknown bundle item type: ${type}`);
  }
  return entry.prompt(content, language);
}
