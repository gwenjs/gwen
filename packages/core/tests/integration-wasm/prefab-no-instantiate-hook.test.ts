/**
 * The engine emits no `prefab:instantiate`: a spy on the bus sees no such event
 * from any spawn path. Every case runs on the real `gwen-core` WASM.
 */
import { describe, expect, it } from "vitest";

import { defineComponent, Types, type GwenEngine } from "../../src/index.js";
import {
  defineActor,
  defineLayout,
  definePrefab,
  placePrefab,
  useLayout,
  usePrefab,
} from "../../src/actor/index.js";
import { useQuery } from "../../src/system/index.js";
import { createRealEngine } from "./harness.js";

const Mark = defineComponent({
  name: "NoInstantiateMark",
  schema: { v: Types.f32 },
  defaults: { v: 0 },
});

const prefab = definePrefab([{ def: Mark, defaults: { v: 7 } }]);

/** Names of the events the engine bus emitted. A spy is the only way to listen to a name the types no longer declare. */
function spyNames(engine: GwenEngine): { names: string[]; off: () => void } {
  const names: string[] = [];
  const off = engine.hooks.afterEach((event) => {
    names.push(event.name);
  });
  return { names, off };
}

async function withLight(run: (engine: GwenEngine) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32 });
  try {
    await run(handle.engine);
  } finally {
    await handle.dispose();
  }
}

describe("prefab:instantiate is never emitted", () => {
  it("an actor spawn calls no prefab:instantiate listener", async () => {
    await withLight(async (engine) => {
      const Actor = defineActor("no-instantiate-actor", prefab, () => ({}));
      await engine.use(Actor._plugin);
      const spy = spyNames(engine);
      try {
        const id = Actor._plugin.spawn();
        expect(engine.getComponent(id, Mark)).toEqual({ v: 7 });
        expect(spy.names).not.toContain("prefab:instantiate");
      } finally {
        spy.off();
      }
    });
  });

  it("usePrefab spawn and placePrefab call no prefab:instantiate listener", async () => {
    await withLight(async (engine) => {
      const Layout = defineLayout(() => ({ tile: placePrefab(prefab) }));
      const spy = spyNames(engine);
      try {
        const spawned = engine.run(() => usePrefab(prefab).spawn());
        const world = engine.run(() => useLayout(Layout, { lazy: true }));
        await engine.run(() => world.load());
        expect(engine.getComponent(spawned, Mark)).toEqual({ v: 7 });
        expect(world.refs.tile?.entityId).toBeDefined();
        expect(spy.names).not.toContain("prefab:instantiate");
      } finally {
        spy.off();
      }
    });
  });

  it("placePrefab in an open chunk loop calls no prefab:instantiate listener", async () => {
    await withLight(async (engine) => {
      engine.addComponent(engine.createEntity(), Mark, { v: 0 });
      const query = engine.run(() => useQuery([Mark]));
      const world = engine.run(() =>
        useLayout(
          defineLayout(() => ({ tile: placePrefab(prefab) })),
          { lazy: true },
        ),
      );
      const spy = spyNames(engine);
      try {
        let loading: Promise<void> = Promise.resolve();
        for (const _chunk of query) {
          loading = world.load();
          break;
        }
        await loading;
        const tile = world.refs.tile;
        expect(tile === undefined ? undefined : engine.getComponent(tile.entityId, Mark)).toEqual({
          v: 7,
        });
        expect(spy.names).not.toContain("prefab:instantiate");
      } finally {
        spy.off();
      }
    });
  });
});
