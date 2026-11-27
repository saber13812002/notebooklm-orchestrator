import type { FastifyInstance } from "fastify";
import {
  templateAvailability,
  templateParamsJsonSchema,
  type CapabilityLevel,
  type ContentTemplate,
} from "@nlo/shared";
import type { AppContext } from "../../app-context.js";

/**
 * M09 (B-P3-1): `GET /api/v1/templates` — the content template catalog.
 *
 * Templates are versioned DATA (ADR-002 decision 4). This route lists the
 * `content_templates` rows (seeded T1–T4) and, for each, an honest
 * `availableFor` computation against the ACTIVE provider's declared capability
 * levels (the honesty rule — ADR-002). A template whose required operations
 * are not all "it works" on the active provider is listed but marked
 * unavailable, never advertised early.
 *
 * Auth: `meta:read` scope when tokens are used (admin implies it); anonymous
 * loopback traffic is allowed, mirroring `/capabilities` and `/provider`.
 */

/**
 * The shared view of one template as returned by `GET /templates` and the MCP
 * `list_templates` tool. The availability is computed against the active
 * provider's capability levels (the honesty rule).
 */
export function templateView(
  template: ContentTemplate,
  activeLevels: Record<string, CapabilityLevel>,
): Record<string, unknown> {
  const availability = templateAvailability(template, activeLevels);
  return {
    id: template.id,
    version: template.version,
    displayName: template.displayName,
    description: template.description,
    inputKinds: [...template.inputKinds],
    status: template.status,
    capabilities: [...template.capabilities],
    artifacts: [...template.artifacts],
    params: templateParamsJsonSchema(template),
    available: availability.available,
    unavailableReason: availability.reason,
  };
}

/**
 * Build the per-operation capability-level map for a provider descriptor's
 * `capabilities` array (operation -> level). Used to feed
 * `templateAvailability`.
 */
export function providerLevelMap(
  capabilities: readonly { operation: string; level: CapabilityLevel }[],
): Record<string, CapabilityLevel> {
  const map: Record<string, CapabilityLevel> = {};
  for (const c of capabilities) {
    map[c.operation] = c.level;
  }
  return map;
}

/** The active provider's level map, or {} when no provider is active. */
function activeProviderLevels(ctx: AppContext): Record<string, CapabilityLevel> {
  const id = ctx.registry.activeId();
  if (!id) return {};
  const descriptor = ctx.registry.get(id);
  if (!descriptor) return {};
  return providerLevelMap(descriptor.capabilities);
}

/** The full `GET /templates` response body (shared by REST + MCP). */
export function templatesResponse(ctx: AppContext): Record<string, unknown> {
  const levels = activeProviderLevels(ctx);
  return {
    templates: ctx.templates.list().map((t) => templateView(t, levels)),
  };
}

export function registerTemplateRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  base: string = "/api/v1",
): void {
  app.get(`${base}/templates`, async () => templatesResponse(ctx));
}
