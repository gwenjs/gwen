/** One definition of the disabled-body decoder and emit loop. Read as source: physics-core imports no dimension. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NAMES = ["emitDisabledBodies", "disabledBodyReason", "decodeDisabledBodyReason"];

const read = (...parts: string[]): string => readFileSync(path.join(packages, ...parts), "utf8");

/** Source files of one package, relative to its `src`. */
function sources(pkg: string): string[] {
  return readdirSync(path.join(packages, pkg, "src"), {
    recursive: true,
    encoding: "utf8",
  }).filter((file) => file.endsWith(".ts"));
}

/** Source files of one package that define `name` as a function. */
function definitions(pkg: string, name: string): string[] {
  return sources(pkg).filter((file) =>
    new RegExp(`\\bfunction\\s+${name}\\b`).test(read(pkg, "src", file)),
  );
}

/** Source files of one package whose text matches `pattern`. */
function matching(pkg: string, pattern: RegExp): string[] {
  return sources(pkg).filter((file) => pattern.test(read(pkg, "src", file)));
}

describe("disabled bodies single source", () => {
  it("decoder and emit loop are defined once, in physics-core", () => {
    expect(definitions("physics-core", "decodeDisabledBodyReason")).toEqual(["disabled-bodies.ts"]);
    expect(definitions("physics-core", "emitDisabledBodies")).toEqual(["disabled-bodies.ts"]);
    for (const pkg of ["physics2d", "physics3d"]) {
      for (const name of NAMES) {
        expect(definitions(pkg, name), `${pkg} ${name}`).toEqual([]);
      }
      expect(matching(pkg, /return "non-finite"/), `${pkg} decoder body`).toEqual([]);
      expect(matching(pkg, /callHook\("physics[23]d:body-disabled"/), `${pkg} emit`).toEqual([]);
    }
  });
});
