import { randomBytes } from "node:crypto";
import type { Db } from "../db/db.js";
import type { BundleItemType } from "@nlo/shared";

/**
 * BundlesRepo (Step 3a): the writer/reader for the bundles + bundle_items
 * tables. A bundle is a parent record that orchestrates multiple child jobs
 * (one per requested content type).
 *
 * ID scheme:
 *   - bundle:  `b_` + 32 hex chars
 *   - item:    `bi_` + 16 hex chars
 */

export interface BundleRow {
  id: string;
  status: string;
  content: string;
  language: string;
  title: string | null;
  /** Step 5 (bridge): JSON metadata (rag, botGate, webhookUrl). */
  metadata: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface BundleItemRow {
  id: string;
  bundleId: string;
  type: string;
  jobId: string | null;
  status: string;
  createdAt: string;
}

export class BundlesRepo {
  constructor(private readonly db: Db) {}

  newBundleId(): string {
    return `b_${randomBytes(16).toString("hex")}`;
  }

  newItemId(): string {
    return `bi_${randomBytes(8).toString("hex")}`;
  }

  create(input: {
    content: string;
    language: string;
    title?: string | null;
    metadata?: string | null;
  }): BundleRow {
    const id = this.newBundleId();
    const now = this.db.now();
    this.db.raw
      .prepare(
        `INSERT INTO bundles (id, status, content, language, title, metadata, created_at)
         VALUES (?, 'created', ?, ?, ?, ?, ?)`,
      )
      .run(id, input.content, input.language, input.title ?? null, input.metadata ?? null, now);
    return this.get(id)!;
  }

  get(id: string): BundleRow | null {
    const row = this.db.raw.prepare("SELECT * FROM bundles WHERE id = ?").get(id) as
      Record<string, unknown> | undefined;
    return row ? this.mapBundle(row) : null;
  }

  setStatus(id: string, status: string, completedAt?: string | null): void {
    this.db.raw
      .prepare(
        "UPDATE bundles SET status = ?, completed_at = COALESCE(?, completed_at) WHERE id = ?",
      )
      .run(status, completedAt ?? null, id);
  }

  createItem(input: {
    bundleId: string;
    type: BundleItemType;
    jobId: string | null;
  }): BundleItemRow {
    const id = this.newItemId();
    const now = this.db.now();
    this.db.raw
      .prepare(
        `INSERT INTO bundle_items (id, bundle_id, type, job_id, status, created_at)
         VALUES (?, ?, ?, ?, 'queued', ?)`,
      )
      .run(id, input.bundleId, input.type, input.jobId, now);
    return this.getItem(id)!;
  }

  getItem(id: string): BundleItemRow | null {
    const row = this.db.raw.prepare("SELECT * FROM bundle_items WHERE id = ?").get(id) as
      Record<string, unknown> | undefined;
    return row ? this.mapItem(row) : null;
  }

  updateItemJob(itemId: string, jobId: string, status: string): void {
    this.db.raw
      .prepare("UPDATE bundle_items SET job_id = ?, status = ? WHERE id = ?")
      .run(jobId, status, itemId);
  }

  setItemStatus(itemId: string, status: string): void {
    this.db.raw.prepare("UPDATE bundle_items SET status = ? WHERE id = ?").run(status, itemId);
  }

  listItems(bundleId: string): BundleItemRow[] {
    const rows = this.db.raw
      .prepare("SELECT * FROM bundle_items WHERE bundle_id = ? ORDER BY rowid")
      .all(bundleId) as Record<string, unknown>[];
    return rows.map((r) => this.mapItem(r));
  }

  /** Find the item of a given type within a bundle (e.g. deep_dive). */
  findItemByType(bundleId: string, type: string): BundleItemRow | null {
    const row = this.db.raw
      .prepare("SELECT * FROM bundle_items WHERE bundle_id = ? AND type = ? LIMIT 1")
      .get(bundleId, type) as Record<string, unknown> | undefined;
    return row ? this.mapItem(row) : null;
  }

  /**
   * Step 5 (bridge): find the bundle that contains a given job id
   * (via bundle_items.job_id). Used to dispatch bundle.completed when
   * the last item reaches terminal state.
   */
  findBundleByJobId(jobId: string): { bundleId: string; item: BundleItemRow } | null {
    const row = this.db.raw
      .prepare("SELECT * FROM bundle_items WHERE job_id = ? LIMIT 1")
      .get(jobId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return { bundleId: String(row.bundle_id), item: this.mapItem(row) };
  }

  private mapBundle(row: Record<string, unknown>): BundleRow {
    return {
      id: String(row.id),
      status: String(row.status),
      content: String(row.content),
      language: String(row.language),
      title: row.title == null ? null : String(row.title),
      metadata: row.metadata == null ? null : String(row.metadata),
      createdAt: String(row.created_at),
      completedAt: row.completed_at == null ? null : String(row.completed_at),
    };
  }

  private mapItem(row: Record<string, unknown>): BundleItemRow {
    return {
      id: String(row.id),
      bundleId: String(row.bundle_id),
      type: String(row.type),
      jobId: row.job_id == null ? null : String(row.job_id),
      status: String(row.status),
      createdAt: String(row.created_at),
    };
  }
}
