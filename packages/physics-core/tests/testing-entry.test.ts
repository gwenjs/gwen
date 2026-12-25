import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SPECIFIER = "@gwenjs/physics-core/testing";
const TRACKER = /createSensorTracker|\bSensorTracker\b|\.\/testing/;

const read = (file: string): string => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

describe("physics-core testing entry", () => {
  it("physics-core ships no testing entry and no sensor tracker", async () => {
    expect(JSON.parse(read("package.json"))).not.toHaveProperty(["exports", "./testing"]);
    expect(JSON.parse(read("public-api.snap.json"))).not.toHaveProperty(["./testing"]);
    for (const file of ["public-api.snap.json", "README.md", "vite.config.ts"]) {
      expect(read(file), file).not.toMatch(TRACKER);
    }
    // No subpath alias is left either.
    const loaded: unknown = await import(/* @vite-ignore */ SPECIFIER).catch(() => undefined);
    expect(loaded).toBeUndefined();
  });
});
