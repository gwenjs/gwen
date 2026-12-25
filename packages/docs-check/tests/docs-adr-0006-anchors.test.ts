import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findRustPin, readRustFiles } from "../src/rust-pin.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ADR = "internals-docs/adr/0006-wasm-size-baselines-rapier-0-36.md";
const WORLDS = [
  "crates/gwen-core/src/physics2d/world.rs",
  "crates/gwen-core/src/physics3d/world.rs",
];
/** What the ADR names about the empty soft body set, as it is written in both `world.rs`. */
const SYMBOLS = [
  "soft_bodies: SoftBodySet,",
  "soft_bodies: SoftBodySet::new()",
  "&mut self.soft_bodies",
  "self.pipeline.step(",
];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

describe("ADR 0006 soft body sites", () => {
  it("ADR 0006 names the soft body sites of both physics worlds and each one exists", () => {
    const adr = read(ADR);
    const start = adr.indexOf("- `PhysicsPipeline::step` takes a `SoftBodySet`");
    expect(start, "the soft body bullet is missing").toBeGreaterThanOrEqual(0);
    const bullet = adr.slice(start, adr.indexOf("\n", start));
    expect(bullet, "a line number cite rots with every edit of world.rs").not.toMatch(
      /world\.rs:\d+|`:\d+`/,
    );
    for (const world of WORLDS) {
      expect(bullet, `the bullet does not name ${world}`).toContain(world);
      const dir = path.join(repoRoot, path.dirname(world));
      for (const symbol of SYMBOLS) {
        expect(findRustPin({ dir, text: symbol }).count, `${world} lost ${symbol}`).toBeGreaterThan(
          0,
        );
        expect(bullet, `the bullet does not name ${symbol}`).toContain(symbol.replace(/,$/, ""));
      }
      // `&mut self.soft_bodies` also feeds `rigid_body_set.remove(...)`: the ADR claim is the step call.
      const callHoldsSoftBodies = readRustFiles(dir).some((file) => {
        const step = file.text.indexOf("self.pipeline.step(");
        if (step === -1) return false;
        const call = file.text.slice(step, file.text.indexOf(");", step));
        return call.includes("&mut self.soft_bodies");
      });
      expect(callHoldsSoftBodies, `${world}: pipeline.step no longer takes the soft body set`).toBe(
        true,
      );
    }
  });
});

describe("ADR 0006 levers table", () => {
  it("ADR 0006 dates a lto correction under the levers table", () => {
    const adr = read(ADR);
    const lines = adr
      .slice(adr.indexOf("## Levers tested"), adr.indexOf("## Consequences"))
      .split("\n");
    expect(lines, "the lto row of the table changed").toContain(
      "| `lto`, `strip` | already tuned (`Cargo.toml:19`, `:21`) | nothing to gain |",
    );
    const lastRow = lines.reduce((found, line, at) => (line.startsWith("|") ? at : found), -1);
    const corrections = lines
      .slice(lastRow + 1)
      .filter(
        (line) =>
          /\b\d{4}-\d{2}-\d{2}\b/.test(line) &&
          line.includes("`lto`") &&
          line.includes("](./0003-wasm-build-profile.md)"),
      );
    expect(corrections, "no dated lto correction under the table").toHaveLength(1);
  });
});
