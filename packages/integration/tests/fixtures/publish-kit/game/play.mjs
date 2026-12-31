// One scene of the installed kit, played by Node on the real WASM: `node play.mjs rain`.
import { useActor } from "@gwenjs/core/actor";
import { createRealEngine, startScenes } from "@gwenjs/core/testing";
import { Drop, Rain, Sky } from "@publish-kit/drops";

const scene = { rain: Rain, sky: Sky }[process.argv[2]];
const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
try {
  const { engine } = handle;
  await handle.advance(0, 1 / 60);
  await startScenes(engine, (registry) => registry.register(scene), scene.sceneName);
  await handle.advance(1, 1 / 60);
  // A production run has no inspector.
  const inspected = engine.tryInject("introspection");
  const listed = inspected?.entities({ offset: 0, limit: 16 }).items ?? [];
  const names = listed.map(({ id }) => inspected.entity(id).actor.name).sort();
  const drops = engine.run(() => useActor(Drop).count());
  process.stdout.write(JSON.stringify({ drops, names }));
} finally {
  await handle.dispose();
}
