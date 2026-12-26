/** One definition of `onContact`. Read as source: physics-core imports no dimension. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (...parts: string[]): string => readFileSync(path.join(packages, ...parts), "utf8");

describe("composable single source", () => {
  it("the 2D and 3D entries re-export the base functions", () => {
    // No sensor call: the collider handles carry `onEnter` / `onExit`.
    // 2D gives the same function the type of its own contact.
    const reexports = {
      physics2d: "Contact2D) => void) => void = ownContact;",
      physics3d: `export { onContact } from "@gwenjs/physics-core";`,
    };
    for (const [pkg, reexport] of Object.entries(reexports)) {
      expect(read(pkg, "src/index.ts"), pkg).toContain(reexport);
      const src = path.join(packages, pkg, "src");
      const files = readdirSync(src, { recursive: true, encoding: "utf8" });
      const defined = files.filter(
        (file) => file.endsWith(".ts") && /\bfunction\s+onContact\b/.test(read(pkg, "src", file)),
      );
      expect(defined, pkg).toEqual([]);
    }
  });
});
