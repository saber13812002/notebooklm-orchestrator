import { z } from "zod";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  ApiError,
  ApiCodes,
  BUNDLE_ITEM_TYPES,
  BUNDLE_PROMPTS,
  getBundlePrompt,
} from "@nlo/shared";
import type { AppContext } from "../../app-context.js";
import { dataPaths } from "../../config.js";
import { resolveWithin } from "@nlo/shared";
import { statSync, createReadStream } from "node:fs";
import { createJobFromText } from "../job-create-text.js";
import "../request-augment.js";
import type { ArtifactRow } from "../../domain/artifacts.repo.js";

/**
 * Step 3a/3b: Bundle API routes.
 *
 *  - POST /api/v1/bundles          — create a bundle (orchestrates child jobs)
 *  - GET  /api/v1/bundles/:id      — bundle status + item statuses
 *  - GET  /api/v1/bundles/:id/audio — 302 redirect to deep_dive audio artifact
 *  - GET  /api/v1/bundles/:id/relay — 302 redirect to an item's artifact by type
 *
 * Auth: requires API token (Bearer) when apiAuthEnforced is true (handled
 * by the v1 onRequest hook). The routes themselves are registered inside
 * the v1 group so they inherit the same auth/scope/audit behavior.
 */

const bundleBody = z.object({
  content: z.string().min(1),
  language: z.string().max(16).min(2),
  items: z.array(z.enum(BUNDLE_ITEM_TYPES)).min(1).optional(),
  title: z.string().max(200).optional().nullable(),
  // Step 7 (contract alignment): RAG metadata superset — accepts BOTH the
  // owner's shape (source, query, answer, citations) AND the existing shape
  // (question, greenAnswers, userId, notebookPublicUrl, radioTab). All fields
  // are optional; each field is stored as-given in the metadata JSON column.
  // query ≈ question (alias), answer ≈ greenAnswers (related concept).
  rag: z
    .object({
      // Owner's shape
      source: z.string().max(200).optional(),
      query: z.string().max(5000).optional(),
      answer: z.string().max(50000).optional(),
      citations: z.array(z.string().max(500)).max(20).optional(),
      // Existing shape (Step 5)
      question: z.string().max(5000).optional(),
      greenAnswers: z.array(z.string().max(50000)).max(50).optional(),
      userId: z.string().max(200).optional(),
      notebookPublicUrl: z.string().url().max(2048).optional(),
      radioTab: z
        .object({
          channel: z.string().max(200).optional(),
          program: z.string().max(200).optional(),
          linked: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
  botGate: z
    .object({
      bot: z.string().max(64).optional(),
      freeItems: z.number().int().min(0).max(100).optional(),
      requiresLogin: z.boolean().optional(),
      loginPrompt: z.string().max(500).optional(),
      botUrl: z.string().max(500).optional(),
    })
    .optional(),
  webhookUrl: z.string().url().max(2048).optional().nullable(),
});

const relayQuery = z.object({
  type: z.enum(BUNDLE_ITEM_TYPES),
});

/** Map a job status to a bundle item status (simplified). */
function mapJobStatusToItem(jobStatus: string | null): string {
  if (!jobStatus) return "queued";
  switch (jobStatus) {
    case "SUCCEEDED":
      return "completed";
    case "FAILED":
    case "CANCELLED":
      return "failed";
    case "CREATED":
    case "QUEUED":
    case "VALIDATING":
    case "WAITING_FOR_ACCOUNT":
    case "WAITING_FOR_PROXY":
    case "RETRY_WAIT":
      return "queued";
    case "RUNNING":
    case "CANCEL_REQUESTED":
      return "processing";
    case "NEEDS_ATTENTION":
      return "failed";
    default:
      return "queued";
  }
}

/** Compute the aggregate bundle status from its items. */
function computeBundleStatus(items: { status: string }[]): string {
  if (items.length === 0) return "created";
  const allCompleted = items.every((i) => i.status === "completed");
  if (allCompleted) return "completed";
  const anyFailed = items.some((i) => i.status === "failed");
  const anyProcessing = items.some((i) => i.status === "processing" || i.status === "queued");
  if (anyFailed && !anyProcessing) return "partial";
  if (anyProcessing) return "processing";
  return "failed";
}

export function registerBundleRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  base: string = "/api/v1",
): void {
  // Helper: build the artifact view (same shape as jobs.ts artifactView).
  const artifactView = (a: ArtifactRow) => ({
    id: a.id,
    filename: a.filename,
    mediaType: a.mediaType,
    size: a.size,
    source: a.source,
    durationSeconds: a.durationSeconds,
    codec: a.codec,
    sha256: a.sha256,
    createdAt: a.createdAt,
    downloadUrl: `${base}/artifacts/${a.id}/download`,
  });

  // Helper: find the first audio artifact (mp3 preferred) for a job.
  const findAudioArtifact = (jobId: string): ArtifactRow | null => {
    const artifacts = ctx.artifacts.listByJob(jobId);
    // Prefer mp3, then m4a/wav
    const mp3 = artifacts.find((a) => a.mediaType === "audio/mpeg");
    if (mp3) return mp3;
    const audio = artifacts.find((a) => a.mediaType.startsWith("audio/"));
    return audio ?? null;
  };

  // Helper: redirect to an artifact's download URL.
  const redirectArtifact = (req: FastifyRequest, reply: FastifyReply, art: ArtifactRow): void => {
    // Ownership check (same as sendArtifact in jobs.ts).
    if (art.tokenId !== null) {
      const tok = req.apiToken ?? null;
      const owned = tok !== null && (tok.id === art.tokenId || tok.scopes.includes("admin"));
      if (!owned) {
        throw new ApiError(ApiCodes.forbidden, "artifact belongs to a different owner", 403);
      }
    }
    reply.redirect(`${base}/artifacts/${art.id}/download`);
  };

  // ---------------------------------------------------------------------------
  // POST /api/v1/bundles — create a bundle
  // ---------------------------------------------------------------------------
  app.post(`${base}/bundles`, async (req, reply) => {
    const body = bundleBody.parse(req.body);
    const items = body.items ?? [...BUNDLE_ITEM_TYPES];

    // Validate language (must be a known code).
    const lang = body.language.trim().toLowerCase();
    if (!/^[a-z]{2}(-[a-z]{2,4})?$/.test(lang)) {
      throw new ApiError(ApiCodes.validation, "invalid language code", 400);
    }

    // Step 5 (bridge): build the metadata JSON (only include provided fields).
    const metaObj: Record<string, unknown> = {};
    if (body.rag) metaObj.rag = body.rag;
    if (body.botGate) metaObj.botGate = body.botGate;
    if (body.webhookUrl) metaObj.webhookUrl = body.webhookUrl;
    const metadata = Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : null;

    // Create the bundle record.
    const bundle = ctx.bundles.create({
      content: body.content,
      language: lang,
      title: body.title?.trim() || null,
      metadata,
    });

    // Create a child job for each requested item.
    const createdItems: {
      itemId: string;
      type: string;
      jobId: string;
      status: string;
    }[] = [];

    for (const type of items) {
      const prompt = getBundlePrompt(type, body.content, lang);
      const itemTitle = body.title?.trim() ? `${body.title.trim()} — ${type}` : `${type} (${lang})`;

      const { job } = await createJobFromText(
        ctx,
        {
          text: body.content,
          title: itemTitle,
          metadata: { language: lang },
          summary: { enabled: true, prompt },
        },
        { tokenId: req.apiToken?.id ?? null },
      );

      const item = ctx.bundles.createItem({
        bundleId: bundle.id,
        type,
        jobId: job.id,
      });

      createdItems.push({
        itemId: item.id,
        type,
        jobId: job.id,
        status: "queued",
      });

      ctx.webhooks.publish(job.id, "job.created");
    }

    return reply.code(201).send({
      bundleId: bundle.id,
      status: "created",
      items: createdItems,
      createdAt: bundle.createdAt,
    });
  });

  // ---------------------------------------------------------------------------
  // GET /api/v1/bundles/:id — bundle status
  // ---------------------------------------------------------------------------
  app.get<{ Params: { id: string } }>(`${base}/bundles/:id`, async (req) => {
    const bundle = ctx.bundles.get(req.params.id);
    if (!bundle) throw new ApiError(ApiCodes.notFound, "bundle not found", 404);

    const items = ctx.bundles
      .listItems(bundle.id)
      .map((item: { id: string; type: string; jobId: string | null; status: string }) => {
        const job = item.jobId ? ctx.jobs.get(item.jobId) : null;
        const status = job ? mapJobStatusToItem(job.status) : item.status;
        const artifacts =
          job && job.status === "SUCCEEDED"
            ? ctx.artifacts.listByJob(job.id).map(artifactView)
            : undefined;
        return {
          itemId: item.id,
          type: item.type,
          jobId: item.jobId,
          status,
          ...(artifacts ? { artifacts } : {}),
        };
      });

    const bundleStatus = computeBundleStatus(items);

    // Step 5 (bridge): parse and return metadata if present.
    let parsedMeta: Record<string, unknown> | undefined;
    if (bundle.metadata) {
      try {
        parsedMeta = JSON.parse(bundle.metadata);
      } catch {
        parsedMeta = undefined;
      }
    }

    return {
      bundleId: bundle.id,
      status: bundleStatus,
      items,
      createdAt: bundle.createdAt,
      ...(bundle.completedAt ? { completedAt: bundle.completedAt } : {}),
      ...(parsedMeta ? { metadata: parsedMeta } : {}),
    };
  });

  // ---------------------------------------------------------------------------
  // GET /api/v1/bundles/:id/audio — 302 to deep_dive audio
  // ---------------------------------------------------------------------------
  app.get<{ Params: { id: string } }>(`${base}/bundles/:id/audio`, async (req, reply) => {
    const bundle = ctx.bundles.get(req.params.id);
    if (!bundle) throw new ApiError(ApiCodes.notFound, "bundle not found", 404);

    const item = ctx.bundles.findItemByType(bundle.id, "deep_dive");
    if (!item || !item.jobId) {
      // No deep_dive item: check if any item is still in flight.
      const allItems = ctx.bundles.listItems(bundle.id);
      const anyInFlight = allItems.some((i: { jobId: string | null }) => {
        const j = i.jobId ? ctx.jobs.get(i.jobId) : null;
        return j && !["SUCCEEDED", "FAILED", "CANCELLED"].includes(j.status);
      });
      if (anyInFlight) {
        return reply.code(202).send({ status: "processing" });
      }
      throw new ApiError(ApiCodes.notFound, "no deep_dive item in this bundle", 404);
    }

    const job = ctx.jobs.get(item.jobId);
    if (!job || job.status !== "SUCCEEDED") {
      return reply.code(202).send({ status: "processing" });
    }

    const art = findAudioArtifact(job.id);
    if (!art) {
      throw new ApiError(ApiCodes.notFound, "no audio artifact found for deep_dive job", 404);
    }

    redirectArtifact(req, reply, art);
  });

  // ---------------------------------------------------------------------------
  // GET /api/v1/bundles/:id/relay?type=...[&public=1] — 302 to an item's
  // artifact, or 200 JSON public relay URL when ?public=1 and NLO_RELAY_BASE_URL
  // is configured.
  // ---------------------------------------------------------------------------
  app.get<{ Params: { id: string }; Querystring: { type?: string; public?: string } }>(
    `${base}/bundles/:id/relay`,
    async (req, reply) => {
      const bundle = ctx.bundles.get(req.params.id);
      if (!bundle) throw new ApiError(ApiCodes.notFound, "bundle not found", 404);

      let type: string;
      try {
        type = relayQuery.parse({ type: req.query.type }).type;
      } catch {
        throw new ApiError(
          ApiCodes.validation,
          "type query param is required and must be a valid bundle item type",
          400,
        );
      }

      const item = ctx.bundles.findItemByType(bundle.id, type);
      if (!item || !item.jobId) {
        throw new ApiError(ApiCodes.notFound, `no ${type} item in this bundle`, 404);
      }

      const job = ctx.jobs.get(item.jobId);
      if (!job || job.status !== "SUCCEEDED") {
        return reply.code(202).send({ status: "processing" });
      }

      // For audio types, prefer audio artifacts; for text types, any artifact.
      const artifacts = ctx.artifacts.listByJob(job.id);
      const isAudioType = type === "deep_dive" || type === "audio_summary";
      const art = isAudioType ? findAudioArtifact(job.id) : (artifacts[0] ?? null);

      if (!art) {
        throw new ApiError(ApiCodes.notFound, `no artifact found for ${type}`, 404);
      }

      // Step 5 (bridge): ?public=1 returns a 200 JSON public relay URL
      // instead of a 302 redirect, for external services that need a
      // direct URL to hand off to their own infrastructure.
      // Step 7 (contract alignment): URL format per EXTERNAL_SERVICE_CONTRACT
      // §I.5: `${NLO_RELAY_BASE_URL}/nlo/relay/${bundleId}?type=${type}`.
      if (req.query.public === "1" && ctx.config.relayBaseUrl) {
        return reply.code(200).send({
          url: `${ctx.config.relayBaseUrl}/nlo/relay/${bundle.id}?type=${type}`,
          sizeBytes: art.size,
          sha256: art.sha256,
        });
      }

      redirectArtifact(req, reply, art);
    },
  );

  // ---------------------------------------------------------------------------
  // GET /api/v1/bundle-prompts?language=fa — list default prompts
  // ---------------------------------------------------------------------------
  app.get<{ Querystring: { language?: string } }>(`${base}/bundle-prompts`, async (req) => {
    const lang = (req.query.language ?? "").trim().toLowerCase() || "fa";
    const prompts = BUNDLE_ITEM_TYPES.map((type) => {
      const entry = BUNDLE_PROMPTS[type];
      return {
        type: entry.type,
        description: entry.description,
        prompt: entry.prompt(`[content]`, lang),
      };
    });
    return { language: lang, prompts };
  });

  // ---------------------------------------------------------------------------
  // GET /api/jobs/:id/artifacts/:artifactId/stream — Range-capable streaming
  // (registered under the jobs base, not the v1 base — mirrors the download
  //  route's path structure)
  // ---------------------------------------------------------------------------
  app.get<{ Params: { id: string; artifactId: string } }>(
    `${base}/jobs/:id/artifacts/:artifactId/stream`,
    (req, reply) => {
      const job = ctx.jobs.get(req.params.id);
      if (!job) throw new ApiError(ApiCodes.notFound, "job not found", 404);
      const art = ctx.artifacts.listByJob(job.id).find((a) => a.id === req.params.artifactId);
      if (!art) throw new ApiError(ApiCodes.notFound, "artifact not found", 404);

      // Ownership check.
      if (art.tokenId !== null) {
        const tok = req.apiToken ?? null;
        const owned = tok !== null && (tok.id === art.tokenId || tok.scopes.includes("admin"));
        if (!owned) {
          throw new ApiError(ApiCodes.forbidden, "artifact belongs to a different owner", 403);
        }
      }

      let file: string;
      try {
        file = resolveWithin(dataPaths(ctx.config.dataDir).jobsDir, art.jobId, art.storageKey);
      } catch {
        throw new ApiError(ApiCodes.notFound, "artifact file not found", 404);
      }
      let stat;
      try {
        stat = statSync(file);
      } catch {
        throw new ApiError(ApiCodes.notFound, "artifact file not found", 404);
      }

      const total = stat.size;
      const contentType = art.mediaType;
      const rangeHeader = req.headers.range;

      if (rangeHeader) {
        // Parse Range: bytes=start-end
        const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
        if (!m) {
          throw new ApiError(ApiCodes.validation, "invalid Range header", 416);
        }
        let start = m[1] ? parseInt(m[1], 10) : 0;
        let end = m[2] ? parseInt(m[2]!, 10) : total - 1;

        if (m[1] === "" && m[2] !== undefined && m[2] !== "") {
          // Suffix range: last N bytes
          const suffixLen = parseInt(m[2], 10);
          start = Math.max(0, total - suffixLen);
          end = total - 1;
        }

        if (start > end || start >= total) {
          reply.header("content-range", `bytes */${total}`);
          throw new ApiError(ApiCodes.validation, "invalid range", 416);
        }
        if (end >= total) end = total - 1;

        const chunk = end - start + 1;
        reply.header("content-type", contentType);
        reply.header("accept-ranges", "bytes");
        reply.header("content-range", `bytes ${start}-${end}/${total}`);
        reply.header("content-length", chunk);
        reply.header(
          "content-disposition",
          `inline; filename="${encodeURIComponent(art.filename)}"`,
        );
        // Step 5 (bridge): relay host hint for external services.
        if (ctx.config.relayBaseUrl) {
          reply.header("x-relay-host", ctx.config.relayBaseUrl);
        }
        reply.code(206);
        const stream = createReadStream(file, { start, end });
        return reply.send(stream);
      }

      // No Range header: full file.
      reply.header("content-type", contentType);
      reply.header("accept-ranges", "bytes");
      reply.header("content-length", total);
      reply.header("content-disposition", `inline; filename="${encodeURIComponent(art.filename)}"`);
      // Step 5 (bridge): relay host hint for external services.
      if (ctx.config.relayBaseUrl) {
        reply.header("x-relay-host", ctx.config.relayBaseUrl);
      }
      return reply.send(createReadStream(file));
    },
  );
}
