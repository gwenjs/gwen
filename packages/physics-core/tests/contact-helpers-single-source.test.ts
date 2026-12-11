/** One definition of the three entity-id contact helpers. Read as source: physics-core imports no dimension. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NAMES = [
  "selectContactsForEntityId",
  "dedupeContactsByPair",
  "selectResolvedContactsForEntityId",
];

const read = (...parts: string[]): string => readFileSync(path.join(packages, ...parts), "utf8");

/** Source files of one package that define `name` as a function. */
function definitions(pkg: string, name: string): string[] {
  const files = readdirSync(path.join(packages, pkg, "src"), {
    recursive: true,
    encoding: "utf8",
  });
  return files.filter(
    (file) =>
      file.endsWith(".ts") && new RegExp(`\\bfunction\\s+${name}\\b`).test(read(pkg, "src", file)),
  );
}

describe("contact helpers single source", () => {
  it("the three entity-id helpers are defined once, in physics-core", () => {
    for (const name of NAMES) {
      expect(definitions("physics-core", name), `physics-core ${name}`).toEqual([
        "contact-helpers.ts",
      ]);
      expect(definitions("physics3d", name), `physics3d ${name}`).toEqual([]);
    }
    expect(definitions("physics2d", "selectResolvedContactsForEntityId")).toEqual([]);
  });
});
