/**
 * A 2D body made by the factory of a placed actor starts at the place pose: the `at` of
 * `placeActor`, else the `set.at` pose of `init`. Real WASM, public API.
 */
import { expect, it } from "vitest";

import {
  defineActor,
  defineLayout,
  definePrefab,
  placeActor,
  useEntityId,
  useLayout,
} from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import { createRealEngine } from "@gwenjs/core/testing";
import "../../src/augment";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useStaticBody } from "../../src/composables/use-static-body";
import { Physics2DPlugin } from "../../src/plugin/index";

const Posed = definePrefab([], { init: (_p: void, set) => set.at(100, 50) });
const BODIES = { dynamic: useDynamicBody, static: useStaticBody, kinematic: useKinematicBody };

it("bodies", async () => {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
    const physics = handle.engine.inject("physics2d");
    const got: string[] = [];
    let y = 0;
    for (const [kind, useBody] of Object.entries(BODIES)) {
      const ids: EntityId[] = [];
      const A = defineActor(`place-pose-${kind}`, Posed, () => {
        ids.push(useEntityId());
        useBody();
      });
      await handle.engine.use(A._plugin);
      // Apart from each other: no body pushes another one.
      y += 200;
      const layout = defineLayout(() => ({
        plain: placeActor(A),
        placed: placeActor(A, { at: [500, y] }),
      }));
      const loaded = handle.engine.run(() => useLayout(layout, { lazy: true }));
      await loaded.load();
      await handle.advance(1, 1 / 60);
      for (const id of ids) {
        const p = physics.getPosition(id);
        got.push(`${kind} ${p && Math.round(p.x)},${p && Math.round(p.y)}`);
      }
      await loaded.dispose();
    }
    expect(got).toEqual([
      "dynamic 100,50",
      "dynamic 500,200",
      "static 100,50",
      "static 500,400",
      "kinematic 100,50",
      "kinematic 500,600",
    ]);
  } finally {
    await handle.dispose();
  }
});
