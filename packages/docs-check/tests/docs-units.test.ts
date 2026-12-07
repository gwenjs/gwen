/**
 * The 2D unit contract is written down: a transform is in world units, one 2D world unit is one CSS
 * pixel at camera zoom 1, `zoom` is pixels per world unit, and 3D is in metres. The pages and the
 * JSDoc of the contract packages say it in English and in French. The `findPath` cell size and the
 * `INVALID_PATH_REQUEST` cause follow the merged code.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findRustPin, readRustFiles } from "../src/rust-pin.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ENGINE_PAGES = ["docs/essentials/engine.md", "docs/fr/essentials/engine.md"];
const RENDERER_PAGES = ["docs/api/renderer-core.md", "docs/fr/api/renderer-core.md"];
const CAMERA_PAGES = ["docs/essentials/cameras.md", "docs/fr/essentials/cameras.md"];
const LAYOUT_PAGES = ["docs/essentials/layouts.md", "docs/fr/essentials/layouts.md"];
const ERRORS_PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];
const PHYSICS_PAGES = ["docs/api/physics2d.md", "docs/fr/api/physics2d.md"];
const PATHFINDING_RS = "crates/gwen-core/src/physics2d/pathfinding.rs";
const ERROR_RS = "crates/gwen-core/src/physics2d/error.rs";

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

function isFrench(file: string): boolean {
  return file.startsWith("docs/fr/");
}

/** The text from the heading that carries `{#anchor}` to the next heading of the same or a higher level. */
function part(page: string, anchor: string): string {
  const lines = page.split("\n");
  const start = lines.findIndex((line) => /^#{1,6} /.test(line) && line.includes(`{#${anchor}}`));
  if (start === -1) return "";
  const level = (/^(#+) /.exec(lines[start] ?? "")?.[1] ?? "#").length;
  const body: string[] = [lines[start] ?? ""];
  for (const line of lines.slice(start + 1)) {
    const heading = /^(#{1,6}) /.exec(line);
    if (heading !== null && (heading[1] ?? "").length <= level) break;
    body.push(line);
  }
  return body.join("\n");
}

/** The text of the section whose heading starts with `head`, up to the next heading. */
function section(page: string, head: string): string {
  const start = page.indexOf(head);
  if (start === -1) return "";
  const rest = page.slice(start + head.length);
  const end = rest.search(/\n##+ /);
  return end === -1 ? rest : rest.slice(0, end);
}

/** The table row of `page` that starts with `prefix`. */
function row(page: string, prefix: string): string {
  return page.split("\n").find((line) => line.startsWith(prefix)) ?? "";
}

/** The JSDoc block that ends right before the first occurrence of `marker`, or "" when code lies between them. */
function docBefore(source: string, marker: string): string {
  const at = source.indexOf(marker);
  if (at === -1) return "";
  const open = source.lastIndexOf("/**", at);
  const close = source.lastIndexOf("*/", at);
  if (open === -1 || close < open) return "";
  return source.slice(close + 2, at).trim() === "" ? source.slice(open, at) : "";
}

/** A number declared as `pub const NAME: type = 1_234;` in a Rust file, without the underscores. */
/** A `pub const` number under the directory of `file`, underscores removed. */
function rustConst(file: string, name: string): string {
  const pattern = new RegExp(`pub const ${name}: \\w+ = ([\\d_]+);`);
  let raw = "";
  for (const item of readRustFiles(path.join(repoRoot, path.dirname(file)))) {
    const match = pattern.exec(item.text);
    if (match?.[1] !== undefined) {
      raw = match[1];
      break;
    }
  }
  const value = raw.replaceAll("_", "");
  expect(value, `${name} is not a plain number in ${file}`).toMatch(/^\d+$/);
  return value;
}

function walk(dir: string, extension: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".vitepress" || name === "superpowers") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, extension, out);
    else if (name.endsWith(extension)) out.push(full);
  }
}

describe("2D unit contract docs", () => {
  it.each(ENGINE_PAGES)(
    "engine page %s states 2D pixels at zoom 1, 3D metres, radians and seconds in its Units section",
    (rel) => {
      const units = part(read(rel), "units");
      expect(units, `${rel} lacks the Units section`).not.toBe("");
      if (isFrench(rel)) {
        expect(units).toContain("Un transform est en unités monde.");
        expect(units).toMatch(/une unité monde vaut un pixel CSS quand le zoom de la caméra est 1/);
        expect(units).toMatch(/En 3D, une unité monde vaut un mètre/);
        expect(units).toMatch(/Les angles sont en radians/);
        expect(units).toMatch(/Le temps est en secondes/);
      } else {
        expect(units).toContain("A transform is in world units.");
        expect(units).toMatch(/one world unit is one CSS pixel when the camera zoom is 1/);
        expect(units).toMatch(/In 3D, one world unit is one metre/);
        expect(units).toMatch(/Angles are radians/);
        expect(units).toMatch(/Time is seconds/);
      }
    },
  );

  it.each(ENGINE_PAGES)(
    "engine page %s says zoom is pixels per world unit and a pixel offset d is d / zoom world units",
    (rel) => {
      const units = part(read(rel), "units");
      if (isFrench(rel)) {
        expect(units).toMatch(/`zoom` est un nombre de pixels par unité monde/);
        expect(units).toMatch(/zoom 2 montre deux fois moins d'unités monde/);
        expect(units).toMatch(/`d \/ zoom` unités monde/);
      } else {
        expect(units).toMatch(/`zoom` is pixels per world unit/);
        expect(units).toMatch(/zoom 2 shows half as many world units/);
        expect(units).toMatch(/`d \/ zoom` world units/);
      }
    },
  );

  it.each(ENGINE_PAGES)(
    "engine page %s says a plugin converts inside itself and gives physics2d with pixelsPerMeter 50 as the example",
    (rel) => {
      const units = part(read(rel), "units");
      const french = isFrench(rel);
      if (french) {
        expect(units).toContain(
          "Un plugin qui lit ou écrit un transform utilise des unités monde.",
        );
        expect(units).toMatch(/convertit en interne et n'expose jamais cette unité/);
        expect(units).toMatch(/`pixelsPerMeter` \(50 par défaut\)/);
        expect(units).toContain("](/fr/api/physics2d#world-units)");
      } else {
        expect(units).toContain("A plugin that reads or writes a transform uses world units.");
        expect(units).toMatch(/converts inside itself and never exposes that unit/);
        expect(units).toMatch(/`pixelsPerMeter` option \(default 50\)/);
        expect(units).toContain("](/api/physics2d#world-units)");
      }
      expect(units).toContain("`physics2d`");
      const physics = read(french ? "docs/fr/api/physics2d.md" : "docs/api/physics2d.md");
      expect(physics, "the link target heading").toMatch(/^### .*\{#world-units\}$/m);
    },
  );

  it.each(RENDERER_PAGES)(
    "renderer-core page %s documents zoom as pixels per world unit and screenToWorld as d / zoom world units",
    (rel) => {
      const page = read(rel);
      const french = isFrench(rel);
      const zoom = row(page, "| `zoom` |");
      expect(zoom).toContain(french ? "Pixels par unité monde" : "Pixels per world unit");
      const screen = section(page, "### `screenToWorld()`");
      expect(screen, "screenToWorld section").not.toBe("");
      expect(screen).toContain(french ? "`d / zoom` unités monde" : "`d / zoom` world units");
    },
  );

  it.each(RENDERER_PAGES)("renderer-core page %s links screenToRay to its own heading", (rel) => {
    const page = read(rel);
    expect(page).toContain("### `screenToRay()`");
    expect(page).toContain("(#screentoray)");
    expect(page).not.toContain("(#screentoway)");
  });

  it.each(CAMERA_PAGES)("cameras page %s documents zoom as pixels per world unit", (rel) => {
    const zoom = row(read(rel), "| `zoom` |");
    expect(zoom).toContain(isFrench(rel) ? "Pixels par unité monde" : "Pixels per world unit");
  });

  it.each(LAYOUT_PAGES)(
    "layouts page %s says the placement position is in world units and links to Units",
    (rel) => {
      const page = read(rel);
      const french = isFrench(rel);
      expect(row(page, "| `at` |")).toContain(french ? "en unités monde" : "in world units");
      expect(page).toContain(
        french ? "(/fr/essentials/engine#units)" : "(/essentials/engine#units)",
      );
    },
  );

  it.each(ERRORS_PAGES)(
    "errors page %s names the cell size and the bounds in cells in the INVALID_PATH_REQUEST cause",
    (rel) => {
      expect(
        findRustPin({
          dir: path.join(repoRoot, path.dirname(ERROR_RS)),
          text: "InvalidCellSize",
        }).count,
        "Rust reason",
      ).toBeGreaterThan(0);
      const cause = part(read(rel), "physics2d-invalid-path-request");
      expect(cause, `${rel} lacks the section`).not.toBe("");
      const french = isFrench(rel);
      expect(cause).toMatch(
        french
          ? /Cause\. Une coordonnée, une distance ou une taille de cellule de chemin est refusée/
          : /Cause\. A path coordinate, distance or cell size is refused/,
      );
      expect(cause).toContain("`cellSize`");
      expect(cause).toContain("error.rs#InvalidCellSize");
      const unit = french ? "cellules" : "cells";
      expect(cause).toContain(`${rustConst(PATHFINDING_RS, "MAX_PATH_DISTANCE")} ${unit}`);
      expect(cause).toContain(`${rustConst(PATHFINDING_RS, "MAX_PATH_COORD")} ${unit}`);
      expect(cause).toContain(
        french
          ? "Les bornes se comptent en cellules de `cellSize`"
          : "Bounds are counted in cells of `cellSize`",
      );
      expect(cause).toContain(
        french ? "`pixelsPerMeter` par défaut" : "defaults to `pixelsPerMeter`",
      );
      expect(cause).toContain(
        french ? "(/fr/api/physics2d#find-path)" : "(/api/physics2d#find-path)",
      );
    },
  );

  it.each(PHYSICS_PAGES)(
    "physics2d api page %s documents findPath cellSize in world units, its default and its bounds in cells",
    (rel) => {
      const page = read(rel);
      const french = isFrench(rel);
      const find = part(page, "find-path");
      expect(find, `${rel} lacks the findPath section`).not.toBe("");
      expect(find).toContain("`cellSize`");
      expect(find).toContain(french ? "unités monde de large" : "world units wide");
      expect(find).toContain(
        french
          ? "`cellSize` vaut `pixelsPerMeter` par défaut"
          : "`cellSize` defaults to `pixelsPerMeter`",
      );
      expect(find).toContain("round(coord / cellSize)");
      expect(find).toContain("cell * cellSize");
      const unit = french ? "cellules" : "cells";
      expect(find).toContain(`${rustConst(PATHFINDING_RS, "MAX_PATH_DISTANCE")} ${unit}`);
      expect(find).toContain(`${rustConst(PATHFINDING_RS, "MAX_PATH_COORD")} ${unit}`);
      expect(find).toContain(`(${rustConst(PATHFINDING_RS, "MAX_PATH_NODES")} points)`);
      expect(find).toContain(
        french
          ? "Les bornes se comptent en cellules, pas en unités monde"
          : "The bounds are counted in cells, not in world units",
      );
      expect(find).toContain(
        french
          ? "(/fr/api/errors#physics2d-invalid-path-request)"
          : "(/api/errors#physics2d-invalid-path-request)",
      );
    },
  );

  it.each(PHYSICS_PAGES)(
    "physics2d api page %s gives findPath a type-checked example with a cellSize",
    (rel) => {
      const find = part(read(rel), "find-path");
      expect(find, `${rel} lacks the findPath section`).not.toBe("");
      expect(find).toContain("```ts check");
      expect(find).toContain("physics.findPath(");
      expect(find).toContain("{ cellSize: 32 }");
    },
  );

  it("the zoom field of CameraProjection is documented in pixels per world unit in the schema", () => {
    const doc = docBefore(read("packages/schema/src/renderer.ts"), "zoom: number;");
    expect(doc).toContain("Pixels per world unit");
    expect(doc).not.toMatch(/World units per pixel/i);
  });

  it("the transform samples of the schema say world units: CSS pixels at zoom 1 in 2D, metres in 3D", () => {
    const source = read("packages/schema/src/transforms.ts");
    const flat = docBefore(source, "export interface TransformSample2D");
    expect(flat).toContain("world units");
    expect(flat).toContain("one CSS pixel at camera zoom 1");
    expect(flat).toContain("radians");
    const deep = docBefore(source, "export interface TransformSample3D");
    expect(deep).toContain("world units");
    expect(deep).toContain("one metre");
  });

  it("the shared transform buffer documents its position slots in world units, not metres", () => {
    const lines = read("packages/core/src/hooks/wasm/shared-memory.ts")
      .split("\n")
      .filter((line) => /^\s*\*\s*slot_offset \+\s*\d+ : pos_[xy]\b.*—/.test(line));
    expect(lines.length).toBe(2);
    for (const line of lines) {
      expect(line).toContain("world units");
      expect(line).not.toMatch(/metres/);
    }
  });

  it("useTransform and the placement options document their positions in world units", () => {
    const handle = read("packages/core/src/actor/runtime/use-transform.ts");
    expect(docBefore(handle, "translate(dx: number, dy: number): void;")).toContain("world units");
    expect(docBefore(handle, "setPosition(x: number, y: number): void;")).toContain("world units");
    const place = read("packages/core/src/actor/runtime/place.ts");
    expect(docBefore(place, "at?:")).toContain("world units");
  });

  it("no page and no source says world units per pixel any more", () => {
    const files: string[] = [];
    walk(path.join(repoRoot, "docs"), ".md", files);
    for (const name of readdirSync(path.join(repoRoot, "packages"))) {
      const src = path.join(repoRoot, "packages", name, "src");
      if (statSync(path.join(repoRoot, "packages", name)).isDirectory() && existsDir(src)) {
        walk(src, ".ts", files);
      }
    }
    const hits = files
      .filter((file) =>
        /world units per pixel|unités monde par pixel/i.test(readFileSync(file, "utf8")),
      )
      .map((file) => path.relative(repoRoot, file));
    expect(hits).toEqual([]);
  });
});

function existsDir(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
