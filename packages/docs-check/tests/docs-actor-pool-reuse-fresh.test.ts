import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function page(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8").replace(/\s+/g, " ");
}

describe("actor pool page — the pose and scale of a reused actor", () => {
  it("the actor pool page says onReset reads the pose and the scale of the place, in EN and FR", () => {
    expect(page("docs/advanced/actor-pool.md")).toContain(
      "`onReset` reads the new pose: the `set.at` pose, under the place of this `acquire()`. The 2D local scale is back to 1, or to the scale of the place, so a scale set in the factory must be set again in `onReset`.",
    );
    expect(page("docs/fr/advanced/actor-pool.md")).toContain(
      "`onReset` lit la nouvelle pose : celle de `set.at`, sous l'emplacement de cet `acquire()`. L'échelle locale 2D revient à 1, ou à celle de l'emplacement : une échelle posée dans la factory doit être posée de nouveau dans `onReset`.",
    );
  });
});
