/** One definition of the three composables. Read as source: physics-core imports no dimension. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NAMES = ["onContact", "onSensorEnter", "onSensorExit"];
/** What each entry re-exports: 3D has no sensor call, its handles carry `onEnter` / `onExit`. */
const REEXPORTED: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["physics2d", NAMES],
  ["physics3d", ["onContact"]],
];
const read = (...parts: string[]): string => readFileSync(path.join(packages, ...parts), "utf8");

describe("composable single source", () => {
  it("the 2D and 3D entries re-export the base functions", () => {
    for (const [pkg, names] of REEXPORTED) {
      const reexport = `export { ${names.join(", ")} } from "@gwenjs/physics-core";`;
      expect(read(pkg, "src/index.ts"), pkg).toContain(reexport);
      const src = path.join(packages, pkg, "src");
      const files = readdirSync(src, { recursive: true, encoding: "utf8" });
      const defined = files.filter(
        (file) =>
          file.endsWith(".ts") &&
          NAMES.some((name) =>
            new RegExp(`\\bfunction\\s+${name}\\b`).test(read(pkg, "src", file)),
          ),
      );
      expect(defined, pkg).toEqual([]);
    }
  });
});
