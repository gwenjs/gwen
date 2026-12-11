/** One definition of the body lifecycle and the force flush. Read as source: physics-core imports no dimension. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NAMES = ["BodyLifecycle", "ForceAccumulator"];
const COMPOSABLES = [
  ["physics2d", "use-dynamic-body.ts"],
  ["physics2d", "use-kinematic-body.ts"],
  ["physics2d", "use-static-body.ts"],
  ["physics3d", "use-dynamic-body.ts"],
  ["physics3d", "use-kinematic-body.ts"],
  ["physics3d", "use-static-body.ts"],
] as const;
const FORCE_FILES = COMPOSABLES.filter(([, file]) => file === "use-dynamic-body.ts");
/** What a composable keeps for itself once the lifecycle and the force sums are shared. */
const SKELETON = [/let\s+_active\b/, /\b_active\s*=\s*(true|false)\b/];
const FORCE_STATE = [/_accFx|_accFy/, /\bnewForceAccum\b/, /\bacc\.x\s*\+=/];

const read = (...parts: string[]): string => readFileSync(path.join(packages, ...parts), "utf8");

/** Source files of one package, relative to its `src`. */
function sources(pkg: string): string[] {
  return readdirSync(path.join(packages, pkg, "src"), {
    recursive: true,
    encoding: "utf8",
  }).filter((file) => file.endsWith(".ts"));
}

/** Source files of one package that declare `name` as a class, function, interface or type. */
function definitions(pkg: string, name: string): string[] {
  return sources(pkg).filter((file) =>
    new RegExp(`\\b(class|function|interface|type)\\s+${name}\\b`).test(read(pkg, "src", file)),
  );
}

/** The text of the first `onBeforeUpdate(` call of `source`, up to its closing `});`. */
function beforeUpdate(source: string): string {
  const start = source.indexOf("onBeforeUpdate(");
  const end = source.indexOf("\n  });", start);
  return start < 0 || end < 0 ? "" : source.slice(start, end);
}

describe("body lifecycle single source", () => {
  it("lifecycle and force flush are defined once, in physics-core", () => {
    for (const name of NAMES) {
      expect(definitions("physics-core", name), name).toEqual(["body-lifecycle.ts"]);
      for (const pkg of ["physics2d", "physics3d"]) {
        expect(definitions(pkg, name), `${pkg} ${name}`).toEqual([]);
      }
    }
    for (const [pkg, file] of COMPOSABLES) {
      const source = read(pkg, "src", "composables", file);
      for (const pattern of [...SKELETON, ...FORCE_STATE]) {
        expect(pattern.test(source), `${pkg}/${file} ${pattern}`).toBe(false);
      }
    }
    for (const [pkg, file] of FORCE_FILES) {
      const block = beforeUpdate(read(pkg, "src", "composables", file));
      expect(block.length, `${pkg}/${file} onBeforeUpdate`).toBeGreaterThan(0);
      expect(/Number\.isFinite|applyImpulse/.test(block), `${pkg}/${file} flush`).toBe(false);
    }
  });
});
