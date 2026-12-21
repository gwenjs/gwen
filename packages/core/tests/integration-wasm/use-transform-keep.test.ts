/**
 * `useTransform()` keeps an existing 2D node: a second call in one factory and a hot swap both
 * keep the pose and the parent. Real WASM, public API only.
 */
import { describe, expect, it } from "vitest";

import type { EntityId } from "@gwenjs/schema";
import {
  defineActor,
  definePrefab,
  useEntityId,
  useTransform,
  type TransformHandle,
} from "../../src/actor/index.js";
import { hotReplaceActor } from "../../src/hmr/index.js";
import { defineComponent, Types } from "../../src/index.js";
import { createRealEngine } from "./harness.js";

const Marker = defineComponent({ name: "UseTransformKeepMarker", schema: { v: Types.u32 } });
const prefab = definePrefab([{ def: Marker, defaults: { v: 1 } }]);

describe("useTransform keeps an existing node (real WASM)", () => {
  it("re-entry: a second useTransform() keeps the pose and the parent, a fresh entity stores 0,0", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 16 });
    try {
      let fresh: TransformHandle | undefined;
      const Parent = defineActor("use-transform-keep-parent", prefab, () => {
        fresh = useTransform();
        return {};
      });
      await handle.engine.use(Parent._plugin);
      const parentId = Parent._plugin.spawn();
      let second: TransformHandle | undefined;
      const Child = defineActor("use-transform-keep-child", prefab, () => {
        const first = useTransform();
        first.setPosition(5, 6);
        first.setParent(parentId);
        second = useTransform();
        return {};
      });
      await handle.engine.use(Child._plugin);
      Child._plugin.spawn();
      await handle.advance(2, 1 / 60);
      expect([
        `${fresh?.worldRaw.x},${fresh?.worldRaw.y} parent=${fresh?.hasParent}`,
        `${second?.worldRaw.x},${second?.worldRaw.y} parent=${second?.hasParent}`,
      ]).toEqual(["0,0 parent=false", "5,6 parent=true"]);
    } finally {
      await handle.dispose();
    }
  });

  it.runIf(__GWEN_DEV__)(
    "hot swap: the new factory keeps the live pose of two actors",
    async () => {
      const handle = await createRealEngine({ variant: "light", maxEntities: 16 });
      try {
        const poses = new Map<EntityId, TransformHandle>();
        const starts = [
          [10, 20],
          [30, 40],
        ];
        let spawned = 0;
        const body = (start: boolean) =>
          defineActor("use-transform-keep-swap", prefab, () => {
            const t = useTransform();
            if (start) {
              const [x, y] = starts[spawned++] ?? [0, 0];
              t.setPosition(x ?? 0, y ?? 0);
            }
            poses.set(useEntityId(), t);
            return {};
          });
        const before = body(true);
        await handle.engine.use(before._plugin);
        const first = before._plugin.spawn();
        const other = before._plugin.spawn();
        await handle.advance(2, 1 / 60);
        const after = body(false);
        const report = await hotReplaceActor(before, after);
        expect(report).toMatchObject({ status: "applied", count: 2 });
        await handle.advance(2, 1 / 60);
        const read = (id: EntityId) => `${poses.get(id)?.worldRaw.x},${poses.get(id)?.worldRaw.y}`;
        expect([read(first), read(other)]).toEqual(["10,20", "30,40"]);
      } finally {
        await handle.dispose();
      }
    },
  );
});
