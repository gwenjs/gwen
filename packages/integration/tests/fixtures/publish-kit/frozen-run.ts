// What the test of the frozen kit drives: the kit as it was built, on the core of today.
import { useActor } from "@gwenjs/core/actor";
import { startScenes } from "@gwenjs/core/bootstrap";
import { createRealEngine } from "@gwenjs/core/testing";
import { Drop, Rain, Sky } from "../publish-kit-frozen/index.js";

/** One scene of the frozen kit on an engine of its own: the drops it has, and its actor names. */
export async function play(scene: "rain" | "sky") {
  const entered = scene === "rain" ? Rain : Sky;
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    const { engine } = handle;
    await handle.advance(0, 1 / 60);
    await startScenes(engine, (registry) => registry.register(entered), entered.sceneName);
    await handle.advance(1, 1 / 60);
    // A production engine has no inspector.
    const inspected = engine.tryInject("introspection");
    const listed = inspected?.entities({ offset: 0, limit: 16 }).items ?? [];
    return {
      drops: engine.run(() => useActor(Drop).count()),
      names: listed.map(({ id }) => inspected?.entity(id)?.actor?.name).sort(),
    };
  } finally {
    await handle.dispose();
  }
}
