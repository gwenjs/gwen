import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
function text(rel: string): string {
  const full = path.join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

interface Prefixes {
  framework: string[];
  plugin: string[];
}

function isPrefixes(value: unknown): value is Prefixes {
  if (typeof value !== "object" || value === null) return false;
  const framework: unknown = Reflect.get(value, "framework");
  const plugin: unknown = Reflect.get(value, "plugin");
  return Array.isArray(framework) && Array.isArray(plugin);
}

/** `prefixesOf` of `scripts/errors-rules.mjs`: table prefixes and namespace rows. */
async function readPrefixes(): Promise<Prefixes> {
  const rules: unknown = await import(
    pathToFileURL(path.join(root, "scripts/errors-rules.mjs")).href
  );
  const prefixesOf: unknown =
    typeof rules === "object" && rules !== null ? Reflect.get(rules, "prefixesOf") : undefined;
  if (typeof prefixesOf !== "function") throw new Error("prefixesOf is not exported");
  const found: unknown = prefixesOf(root);
  if (!isPrefixes(found)) throw new Error("prefixesOf returned an unexpected shape");
  return found;
}

function pull(source: string, pattern: RegExp): string[] {
  return [...source.matchAll(pattern)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

describe("errors pages", () => {
  it("the EN and FR errors pages hold the same anchors and the prefixes of the tables", async () => {
    const english = text("docs/api/errors.md");
    const french = text("docs/fr/api/errors.md");
    const anchors = pull(english, /\{#([a-z0-9-]+)\}/g).sort();
    expect(pull(french, /\{#([a-z0-9-]+)\}/g).sort()).toEqual(anchors);
    const prefix = /^\| `([A-Z][A-Z0-9_]*)`\s+\|/gm;
    const { framework, plugin } = await readPrefixes();
    const expected = [...framework, ...plugin].sort();
    expect(pull(english, new RegExp(prefix)).sort()).toEqual(expected);
    expect(pull(french, new RegExp(prefix)).sort()).toEqual(expected);
  });

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s documents CORE:ACTOR_SPAWN_PENDING and names its readers",
    (rel) => {
      const page = text(rel);
      const head = "### CORE:ACTOR_SPAWN_PENDING {#core-actor-spawn-pending}";
      expect(page).toContain(head);
      expect(page).not.toContain("- `CORE:ACTOR_SPAWN_PENDING` {#core-actor-spawn-pending}");
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      for (const reader of ["placeActor", "useChildren().add", "useActor", "useActorQuery"]) {
        expect(section).toContain(reader);
      }
    },
  );

  it.each([
    ["docs/api/errors.md", "Dev builds only, a warning"],
    ["docs/fr/api/errors.md", "Builds dev seulement, un avertissement"],
  ])(
    "%s documents CORE:ACTOR_POOL_NO_COMPONENT as a dev warning with Cause and Fix",
    (rel, dev) => {
      const page = text(rel);
      const head = "### CORE:ACTOR_POOL_NO_COMPONENT {#core-actor-pool-no-component}";
      expect(page).toContain(head);
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain(`Cause. ${dev}`);
      expect(section).toContain("`pool:<actorName>`");
      expect(section).toContain("`engine.errors`");
      expect(section).toContain("Fix. ");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s names offsetSpace in the Cause of CAMERA:INVALID_FOLLOW_OPTIONS",
    (rel) => {
      const page = text(rel);
      const head = "### CAMERA:INVALID_FOLLOW_OPTIONS {#camera-invalid-follow-options}";
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      const cause = section.slice(section.indexOf("Cause. "), section.indexOf("Fix. "));
      const fix = section.slice(section.indexOf("Fix. "));
      expect(cause).toContain("`offsetSpace`");
      expect(cause).toContain('`"world"`');
      expect(cause).toContain('`"heading"`');
      expect(fix).toContain("`offsetSpace`");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s names the follow verbs in the Cause of CAMERA:NOT_A_CAMERA",
    (rel) => {
      const page = text(rel);
      const head = "### CAMERA:NOT_A_CAMERA {#camera-not-a-camera}";
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      const cause = section.slice(section.indexOf("Cause. "), section.indexOf("Fix. "));
      expect(cause).toContain("`setCameraFollow`");
      expect(cause).toContain("`clearCameraFollow`");
    },
  );

  it("core-bridge pages exist in EN and FR", () => {
    expect(existsSync(path.join(root, "docs/api/core-bridge.md"))).toBe(true);
    expect(existsSync(path.join(root, "docs/fr/api/core-bridge.md"))).toBe(true);
  });

  it("PHYSICS3D:WASM_VARIANT_MISMATCH documents the absent exports in EN and FR", () => {
    for (const rel of ["docs/api/errors.md", "docs/fr/api/errors.md"]) {
      const page = text(rel);
      const head = "### PHYSICS3D:WASM_VARIANT_MISMATCH {#physics3d-wasm-variant-mismatch}";
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain("Cause. ");
      expect(section).toContain("Fix. ");
      expect(section).toContain("absent");
      expect(section).toContain("Missing WASM exports:");
    }
  });
});
