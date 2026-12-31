/** A trait through a real 2D contact: real plugin and WASM, no gravity, 60 Hz, dev and prod. */
import { afterEach, describe, expect, it } from "vitest";

import * as actorEntry from "#gwen/actor";
import { useActor } from "#gwen/actor";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import { disposeWorlds, openEngine } from "../support/build-world";

afterEach(disposeWorlds);

describe("2D contact and a trait", () => {
  it("hero hurts", async () => {
    // Fails on an assertion, not on a TypeError, where the composables are absent.
    expect(actorEntry).toHaveProperty("defineTrait");
    const { Slime } = await import("./fixtures/trait-slime");
    const { Bat } = await import("./fixtures/trait-bat");
    const { Hero } = await import("./fixtures/trait-hero");
    const { handle } = await openEngine(64);
    const { engine } = handle;
    await engine.use(
      Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity: { x: 0, y: 0 } }),
    );
    for (const actor of [Slime, Bat, Hero]) await engine.use(actor.plugin);
    engine.run(() => {
      useActor(Slime).spawn({ at: [-1.2, 0] });
      useActor(Bat).spawn({ at: [1.2, 0] });
      useActor(Hero).spawn({ at: [0, 0] });
    });
    await handle.advance(1, 1 / 60);
    const lives = engine.run(() => [useActor(Slime).get()?.lives(), useActor(Bat).get()?.lives()]);
    expect(lives).toEqual([2, 1]);
  });
});
