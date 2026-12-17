import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const zones = fileURLToPath(new URL("../../src/scene/zones/", import.meta.url));
const coreSrc = fileURLToPath(new URL("../../src/", import.meta.url));

/** Every `.ts` file under `dir`, as a path relative to `dir`. */
function sources(dir: string): string[] {
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith(".ts"));
}

describe("zone modules", () => {
  it("every module of scene/zones is imported by another source file", () => {
    const all = sources(coreSrc).map((file) => ({
      file: `${coreSrc}${file}`,
      code: readFileSync(`${coreSrc}${file}`, "utf8"),
    }));
    const modules = sources(zones).map((file) => file.replace(/\.ts$/, ""));
    expect(modules.length).toBeGreaterThan(2);
    const unused = modules.filter((name) => {
      const own = `${zones}${name}.ts`;
      const base = name.split("/").at(-1) ?? name;
      // The barrel is reached through `zone-entry.ts`, the others by a sibling.
      const spec = base === "index" ? "scene/zones/index.js" : `./${base}.js`;
      return !all.some((source) => source.file !== own && source.code.includes(spec));
    });
    expect(unused).toEqual([]);
  });
});
