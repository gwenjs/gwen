import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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
      const source = read(world);
      for (const symbol of SYMBOLS) {
        expect(source, `${world} lost ${symbol}`).toContain(symbol);
        expect(bullet, `the bullet does not name ${symbol}`).toContain(symbol.replace(/,$/, ""));
      }
      // `&mut self.soft_bodies` also feeds `rigid_body_set.remove(...)`: the ADR claim is the step call.
      const step = source.indexOf("self.pipeline.step(");
      const call = source.slice(step, source.indexOf(");", step));
      expect(call, `${world}: pipeline.step no longer takes the soft body set`).toContain(
        "&mut self.soft_bodies",
      );
    }
  });
});
