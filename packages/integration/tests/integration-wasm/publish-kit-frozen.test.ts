/**
 * @file "A kit built with the oldest 1.x works on the newest 1.x": the output of `gwenLibrary()` for
 * the kit of the page "Publish a kit", built once and committed, played on the core of today.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { useActor } from "@gwenjs/core/actor";
import { startScenes } from "@gwenjs/core/bootstrap";
import { createRealEngine } from "@gwenjs/core/testing";
import { describe, expect, it } from "vitest";

const FROZEN = fileURLToPath(new URL("../fixtures/publish-kit-frozen/index.js", import.meta.url));

/** One scene of the frozen kit on an engine of its own: the drops it has, and its actor names. */
// The kit is loaded by path: it has no types, as the package of a game that runs has none.
async function play(kit: Record<string, any>, scene: string) {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const { engine } = handle;
    await handle.advance(0, 1 / 60);
    await startScenes(engine, (registry) => registry.register(kit[scene]), kit[scene].sceneName);
    await handle.advance(1, 1 / 60);
    const inspected = engine.tryInject("introspection");
    const listed = inspected?.entities({ offset: 0, limit: 16 }).items ?? [];
    return {
      drops: engine.run(() => useActor(kit.Drop).count()),
      names: listed.map(({ id }) => inspected?.entity(id)?.actor?.name).sort(),
    };
  } finally {
    await handle.dispose();
  }
}

describe("the frozen kit", () => {
  it("the frozen kit plays on today's core", async () => {
    expect(existsSync(FROZEN), "the frozen kit").toBe(true);
    expect(readFileSync(FROZEN, "utf8")).toMatch(/commit [0-9a-f]{9}.*Never write it again/);
    const kit = await import(/* @vite-ignore */ FROZEN);

    // `deps`: this scene never names `Drop`, only the actor it spawns does.
    const sky = await play(kit, "Sky");
    // `await`: this one spawns its drop after one.
    const rain = await play(kit, "Rain");

    expect({ sky: sky.drops, rain: rain.drops }).toEqual({ sky: 1, rain: 1 });
    // A production engine has no inspector to read a name with.
    if (__GWEN_DEV__) expect(sky.names).toEqual(["Cloud", "Drop"]);
  });
});
