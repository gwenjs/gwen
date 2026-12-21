/**
 * `prefab:instantiate` no longer routes `extensions.physics2d` to the plugin.
 * Every case runs on the real `gwen-core` WASM.
 */
import { describe, expect, it } from "vitest";

import { defineActor, definePrefab } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types } from "@gwenjs/schema";
import { createRealEngine } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DAPI } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const Marker = defineComponent({
  name: "PrefabRouteRemovedMarker2d",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

/** Spawn one actor of `prefab` on a real physics2d engine and say whether it got a body. */
async function spawnedHasBody(prefab: ReturnType<typeof definePrefab>): Promise<boolean> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
  try {
    const { engine } = handle;
    await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
    const Actor = defineActor(prefab, () => ({}));
    await engine.use(Actor._plugin);
    const id = engine.run(() => Actor._plugin.spawn());
    return engine.inject("physics2d").hasBody(id);
  } finally {
    await handle.dispose();
  }
}

describe("physics2d prefab route removed", () => {
  it("a spawned prefab with a physics2d extension gets no body", async () => {
    const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }], {
      extensions: {
        physics2d: { colliders: [{ shape: "box", hw: 0.5, hh: 0.5 }] },
      },
    });
    expect(await spawnedHasBody(prefab)).toBe(false);
  });

  it("a spawned prefab with empty physics2d colliders gets no body", async () => {
    const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }], {
      extensions: { physics2d: { colliders: [] } },
    });
    expect(await spawnedHasBody(prefab)).toBe(false);
  });
});
