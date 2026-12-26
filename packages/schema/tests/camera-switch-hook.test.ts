/**
 * @file `camera:switch` is declared once, in schema: the render host listens to it and may not
 * depend on `camera-core`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PACKAGES = fileURLToPath(new URL("../../", import.meta.url));

/** Source files of every package that declare a hook named `camera:switch`. */
function declarers(): string[] {
  return readdirSync(PACKAGES)
    .flatMap((name) => {
      try {
        return readdirSync(path.join(PACKAGES, name, "src"), {
          recursive: true,
          encoding: "utf8",
        }).map((file) => path.posix.join(name, "src", file));
      } catch {
        return [];
      }
    })
    .filter(
      (file) =>
        file.endsWith(".ts") &&
        /"camera:switch"\s*:/.test(readFileSync(path.join(PACKAGES, file), "utf8")),
    );
}

describe("camera:switch", () => {
  it("only schema declares camera:switch", () => {
    expect(declarers()).toEqual(["schema/src/runtime-hooks.ts"]);
  });
});
