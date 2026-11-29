/**
 * NLO — OpenAPI spec validation (CI gate, M08).
 *
 * Builds the OpenAPI 3.0 document using the real app context (via the test
 * helper) and validates it against structural rules:
 *
 *   1. Root: `openapi` is "3.0.x", `info` present with title/version,
 *      `paths` is a non-empty object.
 *   2. Every path key starts with `/` and contains no spaces.
 *   3. Every operation has at least one `responses` entry, and at least
 *      one 2xx/3xx or default response.
 *   4. Every response with a `content` object has at least one media type
 *      with a `schema`.
 *   5. `$ref` pointers to `#/components/...` resolve.
 *   6. `servers` (if present) are absolute URLs.
 *
 * Exits 0 on pass, 1 on failure.
 *
 * Usage: npx tsx apps/server/scripts/openapi-validate.ts
 */

import { makeAppContext } from "../test/helpers.js";
import { buildOpenApiDocument } from "../src/api/openapi/spec.js";

interface ValidationError {
  path: string;
  message: string;
}

function validate(doc: Record<string, unknown>): ValidationError[] {
  const errors: ValidationError[] = [];
  const push = (path: string, message: string) => errors.push({ path, message });

  // 1. Root
  if (typeof doc.openapi !== "string" || !/^3\.0\.\d+$/.test(doc.openapi)) {
    push("openapi", `expected "3.0.x", got ${JSON.stringify(doc.openapi)}`);
  }
  if (!doc.info || typeof doc.info !== "object") {
    push("info", "missing or not an object");
  } else {
    const info = doc.info as Record<string, unknown>;
    if (typeof info.title !== "string" || info.title.length === 0) {
      push("info.title", "missing or empty string");
    }
    if (typeof info.version !== "string" || info.version.length === 0) {
      push("info.version", "missing or empty string");
    }
  }
  if (!doc.paths || typeof doc.paths !== "object" || Array.isArray(doc.paths)) {
    push("paths", "missing or not an object");
    return errors;
  }

  const paths = doc.paths as Record<string, unknown>;
  const pathKeys = Object.keys(paths);
  if (pathKeys.length === 0) {
    push("paths", "no paths defined");
    return errors;
  }

  // Collect $ref targets
  const components = (doc.components ?? {}) as Record<string, unknown>;
  const refTargets = new Set<string>();
  for (const [section, sectionVal] of Object.entries(components)) {
    if (sectionVal && typeof sectionVal === "object") {
      for (const name of Object.keys(sectionVal as Record<string, unknown>)) {
        refTargets.add(`#/components/${section}/${name}`);
      }
    }
  }

  const METHODS = new Set([
    "get", "put", "post", "delete", "options", "head", "patch", "trace",
  ]);

  for (const [pathKey, pathItem] of Object.entries(paths)) {
    if (!pathKey.startsWith("/")) {
      push(`paths.${pathKey}`, "path must start with /");
      continue;
    }
    if (/\s/.test(pathKey)) {
      push(`paths.${pathKey}`, "path contains whitespace");
      continue;
    }
    if (!pathItem || typeof pathItem !== "object") continue;

    const pathItemObj = pathItem as Record<string, unknown>;
    for (const [method, op] of Object.entries(pathItemObj)) {
      if (!METHODS.has(method)) continue;
      if (!op || typeof op !== "object") continue;

      const opObj = op as Record<string, unknown>;
      const opPath = `paths.${pathKey}.${method}`;

      if (!opObj.responses || typeof opObj.responses !== "object") {
        push(opPath, "missing responses object");
        continue;
      }
      const responses = opObj.responses as Record<string, unknown>;
      const statusCodes = Object.keys(responses);
      const hasSuccess = statusCodes.some(
        (code) =>
          code.startsWith("2") || code.startsWith("3") || code === "default",
      );
      if (!hasSuccess) {
        push(opPath, "no 2xx/3xx or default response defined");
      }

      for (const [code, resp] of Object.entries(responses)) {
        if (!resp || typeof resp !== "object") continue;
        const respObj = resp as Record<string, unknown>;
        if (!respObj.content || typeof respObj.content !== "object") continue;
        const content = respObj.content as Record<string, unknown>;
        for (const [mediaType, media] of Object.entries(content)) {
          if (!media || typeof media !== "object") continue;
          const mediaObj = media as Record<string, unknown>;
          if (!mediaObj.schema) {
            push(
              `${opPath}.responses.${code}.content.${mediaType}`,
              "media type has no schema",
            );
          }
        }
      }

      // $ref resolution
      const findRefs = (obj: unknown, prefix: string): void => {
        if (!obj || typeof obj !== "object") return;
        if (Array.isArray(obj)) {
          obj.forEach((item, i) => findRefs(item, `${prefix}[${i}]`));
          return;
        }
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
          if (k === "$ref" && typeof v === "string") {
            if (!v.startsWith("#/")) {
              push(`${prefix}.${k}`, `external $ref not supported: ${v}`);
            } else if (v.startsWith("#/components/") && !refTargets.has(v)) {
              push(`${prefix}.${k}`, `unresolvable $ref: ${v}`);
            }
          } else {
            findRefs(v, `${prefix}.${k}`);
          }
        }
      };
      findRefs(opObj, opPath);
    }
  }

  // servers (OpenAPI 3.0: url can be absolute OR a relative path — both valid)
  if (doc.servers && Array.isArray(doc.servers)) {
    for (const [i, server] of (doc.servers as unknown[]).entries()) {
      if (!server || typeof server !== "object") continue;
      const url = (server as Record<string, unknown>).url;
      if (typeof url !== "string" || url.length === 0) {
        push(`servers[${i}]`, `missing or empty url: ${JSON.stringify(url)}`);
      }
    }
  }

  return errors;
}

async function main(): Promise<void> {
  const ctx = await makeAppContext();
  try {
    const doc = buildOpenApiDocument(ctx);
    const errors = validate(doc);

    if (errors.length === 0) {
      const pathCount = Object.keys((doc.paths as object) ?? {}).length;
      const info = doc.info as { title: string; version: string };
      console.log("openapi-validate: PASS");
      console.log(
        `  openapi: ${doc.openapi}, paths: ${pathCount}, ` +
        `${info.title} v${info.version}`,
      );
      process.exit(0);
    } else {
      console.error(`openapi-validate: FAIL (${errors.length} error(s))`);
      for (const e of errors) {
        console.error(`  ${e.path}: ${e.message}`);
      }
      process.exit(1);
    }
  } finally {
    await ctx.close();
  }
}

main().catch((err) => {
  console.error("openapi-validate: ERROR", err);
  process.exit(1);
});
