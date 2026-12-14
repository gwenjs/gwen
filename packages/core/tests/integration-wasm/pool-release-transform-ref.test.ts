/**
 * A released pooled actor is dormant: its `transform:2d` refs read as not live and `has` is false
 * until the next acquire. Real WASM, public API only.
 */
import { afterEach, describe, expect, it } from "vitest";

import type { EntityId, TransformSample2D } from "@gwenjs/schema";
import { entityIndex } from "@gwenjs/schema";
import {
  defineActor,
  onDisable,
  useEntityId,
  defineActorPool,
  definePrefab,
  useActorPool,
  useTransform,
} from "../../src/actor/index.js";
import { defineComponent, Types } from "../../src/index.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Marker = defineComponent({
  name: "PoolReleaseTransformRefMarker",
  schema: { v: Types.u32 },
});

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const handles = opened.splice(0, opened.length);
  for (const handle of handles) await handle.dispose();
});

/** A pool of `size` actors that own a transform node, on a 60 Hz engine. */
async function openRig(size: number, setup: () => void = () => {}) {
  const handle = await createRealEngine({ variant: "light", maxEntities: 16, physicsHz: 60 });
  let installed = false;
  try {
    const reader = handle.engine.tryInject("transform:2d");
    if (reader === undefined) throw new Error("the engine does not provide transform:2d");
    const Actor = defineActor(
      "pool-release-transform-ref",
      definePrefab([{ def: Marker, defaults: { v: 1 } }]),
      () => {
        useTransform();
        setup();
      },
    );
    await handle.engine.use(Actor._plugin);
    const poolDef = defineActorPool(Actor, { size });
    await handle.engine.use(poolDef.plugin);
    const pool = handle.engine.run(() => useActorPool(poolDef));
    opened.push(handle);
    installed = true;
    return {
      handle,
      reader,
      acquire: () => pool.acquire(),
      release: (id: EntityId) => pool.release(id),
      destroyAll: () => pool.destroyAll(),
    };
  } finally {
    if (!installed) await handle.dispose();
  }
}

function sample(): TransformSample2D {
  return { x: -1, y: -1, rotation: -1, scaleX: -1, scaleY: -1 };
}

describe("a pooled actor and its transform:2d ref", () => {
  it("a ref reads not live while dormant and live after acquire", async () => {
    const rig = await openRig(1);
    const { handle, reader } = rig;
    const out = sample();

    // A ref tracked while the actor is already dormant, before any other ref of the engine.
    const first = rig.acquire();
    rig.release(first);
    await handle.advance(2, STEP);
    const late = reader.track(first);
    await handle.advance(2, STEP);
    expect(reader.read(late, out)).toBe(false);

    // A ref tracked while live drops with the release and comes back with the acquire.
    const id = rig.acquire();
    expect(id).toBe(first);
    const ref = reader.track(id);
    await handle.advance(2, STEP);
    expect(reader.read(ref, out)).toBe(true);
    expect(reader.read(late, out)).toBe(true);

    rig.release(id);
    await handle.advance(2, STEP);
    expect(reader.read(ref, out)).toBe(false);
    expect(reader.read(late, out)).toBe(false);

    expect(rig.acquire()).toBe(id);
    await handle.advance(2, STEP);
    expect(reader.read(ref, out)).toBe(true);
    expect(reader.read(late, out)).toBe(true);
  });

  it("a released or destroyed dormant ref stays not live", async () => {
    const rig = await openRig(2);
    const { handle, reader } = rig;
    const out = sample();
    const a = rig.acquire();
    const b = rig.acquire();
    const refA = reader.track(a);
    const refB = reader.track(b);
    await handle.advance(2, STEP);
    expect(reader.read(refA, out)).toBe(true);
    expect(reader.read(refB, out)).toBe(true);

    rig.release(a);
    rig.release(b);
    await handle.advance(2, STEP);
    expect(reader.read(refB, out)).toBe(false);

    // `refA` is released while its actor is dormant: the next acquire does not bring it back.
    reader.release(refA);
    rig.acquire();
    rig.acquire();
    await handle.advance(2, STEP);
    expect(reader.read(refA, out)).toBe(false);
    expect(reader.read(refB, out)).toBe(true);

    // `destroyAll` of a dormant slot: its ref stays not live for good.
    rig.release(b);
    await handle.advance(2, STEP);
    rig.destroyAll();
    await handle.advance(2, STEP);
    expect(reader.read(refB, out)).toBe(false);
  });

  it("read of a ref is false while dormant and true after acquire", async () => {
    const rig = await openRig(1);
    const { handle, reader } = rig;
    const out = sample();
    const id = rig.acquire();
    const ref = reader.track(id);
    await handle.advance(2, STEP);
    expect(reader.read(ref, out)).toBe(true);

    rig.release(id);
    await handle.advance(2, STEP);
    expect(reader.read(ref, out)).toBe(false);
    expect(reader.has(id)).toBe(true);

    expect(rig.acquire()).toBe(id);
    await handle.advance(2, STEP);
    expect(reader.read(ref, out)).toBe(true);
    expect(reader.has(id)).toBe(true);
  });

  describe("a slot freed while its actor was dormant", () => {
    /** A new entity with a transform node that takes the slot of `id`, tracked and read live. */
    async function readsLive(rig: Awaited<ReturnType<typeof openRig>>, id: EntityId) {
      const { handle, reader } = rig;
      const next = handle.engine.createEntity();
      handle.bridge.engine().add_entity_transform(entityIndex(next), 0, 0, 0, 1, 1);
      expect(entityIndex(next)).toBe(entityIndex(id));
      const ref = reader.track(next);
      await handle.advance(2, STEP);
      return reader.read(ref, sample());
    }

    it("a pooled entity destroyed while dormant leaves its slot to read live", async () => {
      const rig = await openRig(1);
      const id = rig.acquire();
      const ref = rig.reader.track(id);
      rig.release(id);
      await rig.handle.advance(2, STEP);
      expect(rig.reader.read(ref, sample())).toBe(false);

      rig.handle.engine.destroyEntity(id);
      expect(await readsLive(rig, id)).toBe(true);
    });

    it("a pooled actor destroyed by its own onDisable leaves its slot to read live", async () => {
      const victim: { id: EntityId | undefined } = { id: undefined };
      const rig = await openRig(2, () => {
        const self = useEntityId("kill-on-disable");
        onDisable(() => {
          if (self === victim.id) rig.handle.engine.destroyEntity(self);
        });
      });
      const doomed = rig.acquire();
      const other = rig.acquire();
      const ref = rig.reader.track(other);
      victim.id = doomed;
      rig.release(doomed);
      rig.release(other);
      await rig.handle.advance(2, STEP);
      // The other actor is dormant as usual; the one that destroyed itself frees its slot.
      expect(rig.reader.read(ref, sample())).toBe(false);
      expect(rig.handle.engine.isAlive(doomed)).toBe(false);
      expect(await readsLive(rig, doomed)).toBe(true);
    });
  });
});
