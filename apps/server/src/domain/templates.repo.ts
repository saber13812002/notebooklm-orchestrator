import type {
  ContentTemplate,
  TemplateArtifact,
  TemplateParamSpec,
} from "@nlo/shared";
import { CONTENT_TEMPLATE_CATALOG } from "@nlo/shared";
import type { Db } from "../db/db.js";

/**
 * TemplatesRepo (M09, B-P3-1): versioned content templates as DATA.
 *
 * ADR-002 decision 4: templates live in the `content_templates` table, one row
 * per (id, version). The in-code `CONTENT_TEMPLATE_CATALOG` is the SEED; the
 * repo re-seeds on boot only when a (id, version) pair is absent, so an
 * operator-edited row is never clobbered. Reads parse the JSON columns back
 * into the shared `ContentTemplate` shape so the create paths, the REST route,
 * and the MCP `list_templates` tool all operate on the same data type.
 *
 * This repo is read-heavy (list / find); the only write is the idempotent
 * boot seed. It never mutates job state (ADR-002 decision 1).
 */
export class TemplatesRepo {
  constructor(private readonly db: Db) {}

  /**
   * Idempotently seed any (id, version) from the in-code catalog that is not
   * yet present. Called at boot (createAppContext). Never overwrites an
   * existing row.
   */
  seedFromCatalog(): number {
    let inserted = 0;
    for (const t of CONTENT_TEMPLATE_CATALOG) {
      const existing = this.db
        .raw.prepare("SELECT 1 FROM content_templates WHERE id = ? AND version = ?")
        .get(t.id, t.version);
      if (existing) continue;
      this.db.raw
        .prepare(
          `INSERT INTO content_templates (
             id, version, display_name, description, input_kinds, prompt,
             params, capabilities, artifacts, status, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          t.id,
          t.version,
          t.displayName,
          t.description,
          JSON.stringify([...t.inputKinds]),
          t.prompt,
          JSON.stringify([...t.params]),
          JSON.stringify([...t.capabilities]),
          JSON.stringify([...t.artifacts]),
          t.status,
          this.db.now(),
        );
      inserted += 1;
    }
    return inserted;
  }

  /** All templates, ordered by id then version. */
  list(): ContentTemplate[] {
    const rows = this.db
      .raw.prepare(
        `SELECT id, version, display_name, description, input_kinds, prompt,
                params, capabilities, artifacts, status
         FROM content_templates ORDER BY id ASC, version DESC`,
      )
      .all();
    return rows.map((r) => this.map(r as Record<string, unknown>));
  }

  /** Active templates only (default list_templates view). */
  listActive(): ContentTemplate[] {
    return this.list().filter((t) => t.status === "active");
  }

  /**
   * Find a template by id and optional version (default: highest version).
   * Mirrors the shared `findTemplate` semantics but over the persisted table.
   */
  find(id: string, version?: number | null): ContentTemplate | null {
    let rows: Record<string, unknown>[];
    if (version === undefined || version === null) {
      rows = this.db
        .raw
        .prepare(
          `SELECT id, version, display_name, description, input_kinds, prompt,
                  params, capabilities, artifacts, status
           FROM content_templates WHERE id = ? ORDER BY version DESC`,
        )
        .all(id) as Record<string, unknown>[];
    } else {
      rows = this.db
        .raw
        .prepare(
          `SELECT id, version, display_name, description, input_kinds, prompt,
                  params, capabilities, artifacts, status
           FROM content_templates WHERE id = ? AND version = ?`,
        )
        .all(id, version) as Record<string, unknown>[];
    }
    return rows.length > 0 ? this.map(rows[0] as Record<string, unknown>) : null;
  }

  private map(row: Record<string, unknown>): ContentTemplate {
    const parseArray = <T>(v: unknown, fallback: T): T => {
      if (typeof v !== "string") return fallback;
      try {
        const parsed: unknown = JSON.parse(v);
        return (Array.isArray(parsed) ? parsed : fallback) as T;
      } catch {
        return fallback;
      }
    };
    return {
      id: String(row.id),
      version: Number(row.version),
      displayName: String(row.display_name),
      description: String(row.description),
      inputKinds: parseArray<string[]>(row.input_kinds, []),
      prompt: String(row.prompt),
      params: parseArray<TemplateParamSpec[]>(row.params, []),
      capabilities: parseArray<string[]>(row.capabilities, []),
      artifacts: parseArray<TemplateArtifact[]>(row.artifacts, []),
      status: row.status === "deprecated" ? "deprecated" : "active",
    };
  }
}
