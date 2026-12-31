/**
 * @file "A kit built with the oldest 1.x works on the newest 1.x": the output of `gwenLibrary()` for
 * the kit of the page "Publish a kit", built once and committed, played on the core of today.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const FROZEN = fileURLToPath(new URL("../fixtures/publish-kit-frozen/index.js", import.meta.url));
const RUN = new URL("../fixtures/publish-kit/frozen-run.ts", import.meta.url).href;

/** What `frozen-run.ts` of the fixtures gives: it imports core, which this package may not. */
interface Run {
  play(scene: "rain" | "sky"): Promise<{ drops: number; names: (string | undefined)[] }>;
}

describe("the frozen kit", () => {
  it("the frozen kit plays on today's core", async () => {
    expect(existsSync(FROZEN), "the frozen kit").toBe(true);
    expect(readFileSync(FROZEN, "utf8")).toMatch(/commit [0-9a-f]{9}.*Never write it again/);
    const run: Run = await import(/* @vite-ignore */ RUN);

    // `deps`: this scene never names `Drop`, only the actor it spawns does.
    const sky = await run.play("sky");
    // `await`: this one spawns its drop after one.
    const rain = await run.play("rain");

    expect({ sky: sky.drops, rain: rain.drops }).toEqual({ sky: 1, rain: 1 });
    // A production engine has no inspector to read a name with.
    if (__GWEN_DEV__) expect(sky.names).toEqual(["Cloud", "Drop"]);
  });
});
