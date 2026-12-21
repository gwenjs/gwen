/**
 * `prefab:instantiate` no longer routes `extensions.physics3d` to the plugin.
 * The case runs on the real `gwen-core` WASM.
 */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "#gwen/core";
import { defineActor, definePrefab } from "#gwen/actor";
import { createRealEngine } from "@gwenjs/core/testing";
import { Physics3DPlugin } from "@gwenjs/physics3d";

const Marker = defineComponent({
  name: "PrefabRouteRemovedMarker3d",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

describe("physics3d prefab route removed", () => {
  it("a spawned prefab with a physics3d extension gets no body", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      const { engine } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 }, maxEntities: 32 }));
      const Actor = defineActor(
        definePrefab([{ def: Marker, defaults: { v: 0 } }], {
          extensions: { physics3d: { body: { kind: "dynamic" } } },
        }),
        () => ({}),
      );
      await engine.use(Actor._plugin);
      const id = engine.run(() => Actor._plugin.spawn());
      const physics = engine.inject("physics3d");
      expect(physics.hasBody(id)).toBe(false);
      expect(physics.getBodyCount()).toBe(0);
    } finally {
      await handle.dispose();
    }
  });
});
