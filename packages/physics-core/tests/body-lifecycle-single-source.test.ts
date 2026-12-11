/** One definition of the body lifecycle and the force flush. Read as source: physics-core imports no dimension. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const COMPOSABLES = ["physics2d", "physics3d"].flatMap((pkg) =>
  ["use-dynamic-body.ts", "use-kinematic-body.ts", "use-static-body.ts"].map(
    (file) => [pkg, file] as const,
  ),
);
/** What a composable no longer keeps once the lifecycle and the force sums are shared. */
const FORBIDDEN = [
  /let\s+_active\b/,
  /\b_active\s*=\s*(true|false)\b/,
  /_accFx|_accFy/,
  /\bnewForceAccum\b/,
  /\bacc\.x\s*\+=/,
];

const read = (...parts: string[]): string => readFileSync(path.join(packages, ...parts), "utf8");

/** Source files of one package that declare `name` as a class, function, interface or type. */
function definitions(pkg: string, name: string): string[] {
  return readdirSync(path.join(packages, pkg, "src"), { recursive: true, encoding: "utf8" }).filter(
    (file) =>
      file.endsWith(".ts") &&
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
    for (const name of ["BodyLifecycle", "ForceAccumulator"]) {
      expect(definitions("physics-core", name), name).toEqual(["body-lifecycle.ts"]);
      for (const pkg of ["physics2d", "physics3d"]) {
        expect(definitions(pkg, name), `${pkg} ${name}`).toEqual([]);
      }
    }
    for (const [pkg, file] of COMPOSABLES) {
      const source = read(pkg, "src", "composables", file);
      for (const pattern of FORBIDDEN) {
        expect(pattern.test(source), `${pkg}/${file} ${pattern}`).toBe(false);
      }
      if (file !== "use-dynamic-body.ts") continue;
      const block = beforeUpdate(source);
      expect(block.length, `${pkg}/${file} onBeforeUpdate`).toBeGreaterThan(0);
      expect(/Number\.isFinite|applyImpulse/.test(block), `${pkg}/${file} flush`).toBe(false);
    }
  });
});
