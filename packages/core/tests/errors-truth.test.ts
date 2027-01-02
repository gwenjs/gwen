import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KitErrorCodes } from "@gwenjs/kit";
import * as schema from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { CoreErrorCodes } from "../src/index.js";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];
const REMOVED = [
  ["KIT:PLUGIN_SETUP_FAILED", "kit-plugin-setup-failed"],
  ["SCHEMA:MODULES_REQUIRED", "schema-modules-required"],
  ["SCHEMA:INVALID_CONFIG", "schema-invalid-config"],
  ["CORE:INVALID_SCENE_ROUTE", "core-invalid-scene-route"],
  ["VITE:HMR_ROUTER_CHANGED", "vite-hmr-router-changed"],
  ["PHYSICS2D:INVALID_PREFAB_EXTENSION", "physics2d-invalid-prefab-extension"],
] as const;
function readText(rel: string): string {
  return readFileSync(path.join(repo, rel), "utf8");
}
/** The `fix` text of one code of the core table, in one language; "" when absent. */
function fixOf(name: string, lang: "en" | "fr"): string {
  const table: unknown = JSON.parse(readText("packages/core/errors.table.json"));
  if (typeof table !== "object" || table === null || !("codes" in table)) return "";
  const codes: unknown = table.codes;
  if (!Array.isArray(codes)) return "";
  for (const code of codes) {
    if (typeof code !== "object" || code === null || !("name" in code)) continue;
    if (code.name !== name || !(lang in code)) continue;
    const text: unknown = code[lang];
    if (typeof text === "object" && text !== null && "fix" in text && typeof text.fix === "string")
      return text.fix;
  }
  return "";
}
/** The heading line of `anchor` and its body, up to the next heading or marker. */
function section(page: string, anchor: string): string {
  const lines = page.split("\n");
  const start = lines.findIndex((line) => line.startsWith("### ") && line.endsWith(`{#${anchor}}`));
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("#") || line.startsWith("<!--"));
  return [lines[start], ...(end === -1 ? rest : rest.slice(0, end))].join("\n");
}
describe("error codes match what can be emitted", () => {
  it("history code has a constant and a fix in both pages", () => {
    const value = new Map(Object.entries(CoreErrorCodes)).get("HISTORY_BUFFERS_UNAVAILABLE");
    expect(value).toBe("CORE:HISTORY_BUFFERS_UNAVAILABLE");
    for (const rel of PAGES) {
      const body = section(readText(rel), "core-history-buffers-unavailable");
      expect(body, rel).toContain(
        "### CORE:HISTORY_BUFFERS_UNAVAILABLE {#core-history-buffers-unavailable}",
      );
      expect(body, rel).toContain("Cause. ");
      expect(body, rel).toContain("Fix. ");
    }
  });
  it("actor name duplicate page", () => {
    const pages = [
      ["docs/api/errors.md", "rename", "at module scope", "shared by import, a name by prefix"],
      [
        "docs/fr/api/errors.md",
        "renommez",
        "au niveau du module",
        "se partage par import, un nom par préfixe",
      ],
    ] as const;
    for (const [rel, rename, scope, rule] of pages) {
      const body = section(readText(rel), "core-actor-name-duplicate");
      expect(body, rel).toContain("### CORE:ACTOR_NAME_DUPLICATE {#core-actor-name-duplicate}");
      expect(body, rel).toContain("Cause. ");
      const fix = body.slice(body.indexOf("Fix. "));
      for (const text of ["Fix. ", rename, "`platformer:`", scope, rule]) {
        expect(fix, rel).toContain(text);
      }
    }
  });
  it("actor file dev rule", () => {
    const pages = [
      [
        "docs/api/errors.md",
        "two files",
        "until the page reloads",
        "Release always refuses",
        "If you are moving the actor, save the old file too.",
      ],
      [
        "docs/fr/api/errors.md",
        "deux fichiers",
        "jusqu'au rechargement de la page",
        "La release refuse toujours",
        "Si vous déplacez l'acteur, enregistrez aussi l'ancien fichier.",
      ],
    ] as const;
    for (const [rel, ...sentences] of pages) {
      const body = section(readText(rel), "core-actor-name-duplicate");
      for (const text of sentences) expect(body, rel).toContain(text);
    }
  });
  it("detached view has cause and fix", () => {
    const value = new Map(Object.entries(CoreErrorCodes)).get("MEMORY_VIEW_DETACHED");
    expect(value).toBe("CORE:MEMORY_VIEW_DETACHED");
    const conditions = [
      ["docs/api/errors.md", "reads `.array` again at each use", "gives the array to nobody"],
      ["docs/fr/api/errors.md", "relit `.array` à chaque usage", "ne donne le tableau à personne"],
    ] as const;
    for (const [rel, reads, keeps] of conditions) {
      const entry = readText(rel)
        .split("\n")
        .find((line) => line.includes("{#core-memory-view-detached}"));
      expect(entry, rel).toContain("Cause. ");
      const fix = entry?.split("Fix. ")[1] ?? "";
      expect(fix, rel).toContain("rereadsArray");
      expect(fix, rel).toContain(reads);
      expect(fix, rel).toContain(keeps);
    }
  });
  it("scene navigation codes have a constant and a fix in both pages", () => {
    const names = [
      "SCENE_UNKNOWN",
      "SCENE_REPLACE_OVERLAY",
      "SCENE_NAV_AWAIT_IN_HANDLER",
      "SCENE_KEEPALIVE_OVERLAY",
      "SCENE_GUARD_LOOP",
      "SCENE_SPAWN_IN_FACTORY",
      "FEATURE_DISABLED",
    ];
    const codes = new Map(Object.entries(CoreErrorCodes));
    for (const name of names) {
      expect(codes.get(name), name).toBe(`CORE:${name}`);
      const anchor = `core-${name.toLowerCase().replaceAll("_", "-")}`;
      for (const rel of PAGES) {
        const body = section(readText(rel), anchor);
        expect(body, `${rel} ${name}`).toContain(`### CORE:${name} {#${anchor}}`);
        expect(body, `${rel} ${name}`).toContain("Cause. ");
        expect(body, `${rel} ${name}`).toContain("Fix. ");
      }
    }
  });
  it("the three P3 spawn codes have a heading, Cause and Fix in both pages", () => {
    for (const name of [
      "ACTOR_SPAWN_AFTER_SCOPE_END",
      "PREFAB_SET_UNKNOWN_COMPONENT",
      "PREFAB_INIT_ASYNC",
    ]) {
      const anchor = `core-${name.toLowerCase().replaceAll("_", "-")}`;
      for (const rel of PAGES) {
        const body = section(readText(rel), anchor);
        expect(body, `${rel} ${name}`).toContain(`### CORE:${name} {#${anchor}}`);
        expect(body, `${rel} ${name}`).toContain("Cause. ");
        expect(body, `${rel} ${name}`).toContain("Fix. ");
      }
    }
  });
  it("the 3D pose pages have a heading, Cause and Fix in both languages", () => {
    for (const rel of PAGES) {
      const body = section(readText(rel), "core-spawn-pose-3d-unavailable");
      expect(body, rel).toContain(
        "### CORE:SPAWN_POSE_3D_UNAVAILABLE {#core-spawn-pose-3d-unavailable}",
      );
      expect(body, rel).toContain("Cause. ");
      expect(body, rel).toContain("Fix. ");
      expect(body, rel).toContain("set.at(x, y, rotation)");
    }
  });

  it("the 3D pose refusal names physics2d only", () => {
    const setter = readText("packages/schema/src/prefab-contracts.ts").split(
      "PrefabSetter<D ex",
    )[1];
    const init = readText("packages/core/src/actor/runtime/prefab-init.ts").split("n runInit(")[0];
    const texts = [
      ...PAGES.map((rel) => section(readText(rel), "core-spawn-pose-3d-unavailable")),
      (setter?.split("  at3d(")[0] ?? "").split("/**").at(-1),
      (init ?? "").split("/**").at(-1),
    ];
    for (const text of texts) {
      expect(text).toContain("physics2d");
      expect(text).not.toMatch(/pool|hot swap|for now|pour l'instant|rechargez|reload/i);
    }
  });
  it("the pages of ACTOR_SPAWN_AFTER_SCOPE_END name the pool acquire and its owner rule", () => {
    const rules = [
      ["docs/api/errors.md", "no scope that asked for it is live"],
      ["docs/fr/api/errors.md", "aucune portée qui l'a demandé n'est vivante"],
    ] as const;
    for (const [rel, rule] of rules) {
      const body = section(readText(rel), "core-actor-spawn-after-scope-end");
      expect(body, rel).toContain("pool");
      expect(body, rel).toContain("acquire()");
      expect(body, rel).toContain(rule);
    }
  });
  it("every public creating handle documents the scope-end throw", () => {
    const docOf = (rel: string, signature: string): string => {
      const text = readText(rel);
      const at = text.indexOf(signature);
      if (at === -1) return `missing signature ${signature}`;
      return text.slice(text.lastIndexOf("/**", at), at);
    };
    const handles = [
      ["packages/core/src/actor/runtime/use-actor.ts", "  spawn(...args: SpawnArgs<Props>)"],
      ["packages/core/src/actor/runtime/use-actor.ts", "  spawnOnce(...args: Props"],
      ["packages/core/src/actor/runtime/use-actor.ts", "  spawn(...args: SpawnArgs<P>)"],
      ["packages/core/src/actor/runtime/use-children.ts", "  add<Props, API>(def"],
      ["packages/core/src/actor/runtime/types.ts", "  load(): Promise<void>"],
      ["packages/core/src/actor/runtime/pool/types.ts", "  acquire(...args: SpawnArgs<Props>)"],
    ] as const;
    for (const [rel, signature] of handles) {
      const doc = docOf(rel, signature);
      expect(doc, `${rel} ${signature}`).toMatch(/@throws[^\n]*CORE:ACTOR_SPAWN_AFTER_SCOPE_END/);
    }
  });
  it("the scene router codes are gone and each page has 310 anchors", () => {
    const schemaValues = Object.values(schema).filter((value) => typeof value === "object");
    for (const rel of PAGES) {
      const page = readText(rel);
      for (const [code, anchor] of REMOVED) {
        expect(page.includes(code), `${rel} ${code}`).toBe(false);
        expect(page.includes(`{#${anchor}}`), `${rel} ${anchor}`).toBe(false);
      }
      // The measured count is 310: 309 before RENDERER:LOOK_INVALID, 308 before RENDERER:CANVAS_UNAVAILABLE, 307 before RENDERER:TILES_INVALID, 306 before VITE:PACKAGE_NOT_COMPILED, 305 before PHYSICS2D:TILEMAP_KEY_SHARED, 304 before CONFORMANCE:FREE_NAME, 303 before CONFORMANCE:NOT_COMPILED, 302 before PHYSICS:MADE_IN_STATE, 301 before CONFORMANCE:DRAWING, 300 before CORE:ACTOR_NAME_DUPLICATE, 299 before CONFORMANCE:KIT_NAME, 300 before PHYSICS:SECOND_COLLISION_TABLE left, 299 before CONFORMANCE:KIT_ENTRY, 298 before VITE:MODULE_NOT_LISTED, 297 before APP:PACKAGE_ISSUES, 296 before CAMERA:BOUNDS_NO_VIEW_SIZE, 295 before VITE:PLUGIN_FILE_NOT_FOUND, 294 before RENDERER:ROOT_NO_SIZE, 293 before CONFORMANCE:MODULE_TYPES, 292 before PHYSICS2D:INVALID_GRAVITY, 290 before KIT:VITE_PLUGIN_INVALID and VITE:PROJECT_ROOT_MISMATCH, 289 before CONFORMANCE:SIDE_EFFECTS, 288 before PHYSICS3D:DENSITY_IGNORED, 287 before VITE:CONTRACT_ENTRY_MISSING, 285 before RENDERER:IMAGE_LOAD_FAILED and RENDERER:COLOR_INVALID, 289 before the four PHYSICS2D and PHYSICS3D layer codes left, 288 before PHYSICS:CONTACT_EXPIRED, 286 before PHYSICS:GROUP_AND_LAYER and PHYSICS:SECOND_COLLISION_TABLE, 285 before PHYSICS:INVALID_COLLISION_GROUPS, 284 before PHYSICS3D:BODY_WITHOUT_COLLIDER, 283 before PHYSICS2D:BODY_WITHOUT_COLLIDER, 282 before PHYSICS3D:INVALID_BODY_RECORD, 281 before PHYSICS3D:COLLISION_EVENTS_DROPPED, 280 before PHYSICS2D:INVALID_BODY_RECORD, 279 before VITE:CHUNK_LOOP_NOT_HOISTED, 278 before PHYSICS2D:COLLIDER_NOT_FOUND, 276 before SPAWN_POSE_3D_UNAVAILABLE, 277 before INVALID_PREFAB_EXTENSION left, 271 before the two frame-loop rows, 272 before the vite row VITE:HMR_ROUTER_CHANGED left, 273 before SCENE_SPAWN_IN_FACTORY, 274 before the three P3 spawn rows, 277 before PHYSICS2D:COLLISION_EVENTS_DROPPED.
      expect([...page.matchAll(/\{#[a-z0-9-]+\}/g)].length, rel).toBe(310);
      expect(section(page, "conformance-drawing"), rel).toContain("### CONFORMANCE:DRAWING ");
      expect(section(page, "conformance-not-compiled"), rel).toContain(
        "### CONFORMANCE:NOT_COMPILED ",
      );
      expect(section(page, "conformance-free-name"), rel).toContain("### CONFORMANCE:FREE_NAME ");
      const twice = section(page, "physics2d-body-already-exists");
      const [both, keep] = rel.startsWith("docs/fr/")
        ? ["deux composables de corps dans un même acteur", "Gardez un seul composable de corps"]
        : ["two body composables in one actor", "Keep one body composable"];
      expect(twice, rel).toContain(both);
      expect(twice, rel).toContain(keep);
      const bare = section(page, "physics2d-body-without-collider");
      expect(bare, rel).toContain("Cause. ");
      expect(bare, rel).toContain("Fix. ");
      const lines = page.split("\n");
      expect(lines.includes("## @gwenjs/schema"), rel).toBe(false);
      const kitEnd = lines.indexOf("<!-- errors-table:end KIT -->");
      const open = lines.indexOf(
        "<!-- errors-table:start SCHEMA | node scripts/errors-table.mjs --write -->",
      );
      expect(kitEnd, rel).toBeGreaterThan(-1);
      expect(
        lines.slice(kitEnd + 1, open).every((line) => line === ""),
        rel,
      ).toBe(true);
      expect(open, rel).toBeGreaterThan(kitEnd);
      expect(lines[open + 1], rel).toBe("<!-- errors-table:end SCHEMA -->");
      const row = lines.find((line) => line.startsWith("| `SCHEMA`"));
      expect(row, rel).toContain("`@gwenjs/schema` (gwen)");
      expect(row, rel).not.toContain("SchemaErrorCodes");
    }
    const kitValues: string[] = Object.values(KitErrorCodes);
    for (const [code] of REMOVED) {
      expect(kitValues).not.toContain(code);
      for (const value of schemaValues) expect(JSON.stringify(value)).not.toContain(code);
    }
    expect(Object.keys(schema)).not.toContain("SchemaErrorCodes");
    const table: unknown = JSON.parse(readText("packages/schema/errors.table.json"));
    expect(table).toMatchObject({ prefix: "SCHEMA", codes: [] });
  });
  it("stale body handle has a fix in both pages", () => {
    for (const rel of PAGES) {
      const body = section(readText(rel), "physics2d-stale-body-handle");
      expect(body, rel).toContain("### PHYSICS2D:STALE_BODY_HANDLE {#physics2d-stale-body-handle}");
      expect(body, rel).toContain("Cause. ");
      expect(body, rel).toContain("Fix. ");
    }
  });
  it("feature disabled fix only says to set features.<feature> = true in gwen.config.ts", () => {
    const en = fixOf("FEATURE_DISABLED", "en");
    const fr = fixOf("FEATURE_DISABLED", "fr");
    expect(en).not.toBe("");
    expect(fr).not.toBe("");
    expect(en).toContain("`features.<feature> = true`");
    expect(en).toContain("gwen.config.ts");
    expect(en).not.toContain("find the use");
    expect(en).not.toContain("gwen:features");
    expect(fr).toContain("`features.<feature> = true`");
    expect(fr).toContain("gwen.config.ts");
    expect(fr).not.toContain("trouver l'usage");
    expect(fr).not.toContain("gwen:features");
  });
  it("feature disabled section of both pages holds the new fix and no use-finding text", () => {
    for (const rel of PAGES) {
      const body = section(readText(rel), "core-feature-disabled");
      expect(body, rel).toContain("`features.<feature> = true`");
      expect(body, rel).toContain("gwen.config.ts");
      expect(body, rel).not.toContain("find the use");
      expect(body, rel).not.toContain("trouver l'usage");
      expect(body, rel).not.toContain("gwen:features");
    }
  });
});
