/**
 * @file "A kit built with the oldest 1.x works on the newest 1.x": the output of `gwenLibrary()` for
 * the kit of the page "Publish a kit", built once and committed, played on the core of today.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const FROZEN = fileURLToPath(new URL("../fixtures/publish-kit-frozen/index.js", import.meta.url));
const RUN = new URL("../fixtures/publish-kit/frozen-run.ts", import.meta.url).href;

/** One scene of the frozen kit on an engine of its own: the drops it has, and its actor names. */
// The kit is loaded by path: it has no types, as the package of a game that runs has none.
async function play(run: Record<string, any>, scene: string) {
  const handle = await run.createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const { engine } = handle;
    const entered = run.kit[scene];
    await handle.advance(0, 1 / 60);
    await run.startScenes(
      engine,
      (registry: { register(scene: unknown): void }) => registry.register(entered),
      entered.sceneName,
    );
    await handle.advance(1, 1 / 60);
    const inspected = engine.tryInject("introspection");
    const listed: { id: unknown }[] = inspected?.entities({ offset: 0, limit: 16 }).items ?? [];
    return {
      drops: engine.run(() => run.useActor(run.kit.Drop).count()),
      names: listed.map(({ id }) => inspected.entity(id)?.actor?.name).sort(),
    };
  } finally {
    await handle.dispose();
  }
}

describe("the frozen kit", () => {
  it("the frozen kit plays on today's core", async () => {
    expect(existsSync(FROZEN), "the frozen kit").toBe(true);
    expect(readFileSync(FROZEN, "utf8")).toMatch(/commit [0-9a-f]{9}.*Never write it again/);
    const run = await import(/* @vite-ignore */ RUN);

    // `deps`: this scene never names `Drop`, only the actor it spawns does.
    const sky = await play(run, "Sky");
    // `await`: this one spawns its drop after one.
    const rain = await play(run, "Rain");

    expect({ sky: sky.drops, rain: rain.drops }).toEqual({ sky: 1, rain: 1 });
    // A production engine has no inspector to read a name with.
    if (__GWEN_DEV__) expect(sky.names).toEqual(["Cloud", "Drop"]);
  });
});
