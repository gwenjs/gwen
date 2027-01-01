/** A sensor side is read from the boxes of the starting step: the Rust doc and both pages say it. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** One line of prose: without the `///` of a Rust doc and its wraps. */
const prose = (file: string) =>
  readFileSync(path.join(root, file), "utf8")
    .replaceAll(/^\s*\/\/\/ ?/gm, "")
    .replaceAll(/\s+/g, " ");

const ENGLISH = "side of a sensor pair is read from the boxes of the step that starts it";

describe("the side of a sensor pair", () => {
  it("pages name the step of a sensor side", () => {
    expect(prose("crates/gwen-core/src/physics2d/world/hit.rs")).toContain(ENGLISH);
    expect(prose("docs/api/physics-core.md")).toContain(ENGLISH);
    expect(prose("docs/fr/api/physics-core.md")).toContain(
      "côté d'une paire avec capteur est lu sur les boîtes du pas qui la commence",
    );
  });
});
