/** A `set` kept from one `init`, called in the `init` of a later spawn, in dev. Real WASM. */
import { expect, it } from "vitest";

import { releaseRun, runInit } from "../../src/actor/runtime/prefab-init";
import type { PrefabSetter } from "../../src/actor/index";
import { defineActor, definePrefab, useActor } from "../../src/actor/index";
import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const STALE = "CORE:PREFAB_INIT_ASYNC";

const Tag = defineComponent({ name: "P3StaleTag", schema: { v: Types.f32 }, defaults: { v: 0 } });

type StaleCall = (set: PrefabSetter<typeof Tag>) => void;

/** The `code` (else the text) of what `fn` throws. */
function thrownBy(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) return error.code;
    return String(error);
  }
  return "no throw";
}

/** Which pose nodes `id` holds. */
function nodes(handle: RealEngineHandle, id: EntityId): { flat: unknown; deep: unknown } {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  return { flat: wasm.has_entity_transform?.(idx), deep: wasm.transform3d_has?.(idx) };
}

/**
 * Spawns five actors: spawn 1 keeps `set`, and the `init` of spawns 2 to 5 makes each call of
 * `calls` on it. Returns what each call threw, then the row and the nodes of each actor.
 */
async function keptAcross(
  variant: "light" | "physics3d",
  name: string,
  calls: readonly StaleCall[],
) {
  const handle = await createRealEngine({ variant, maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    let kept: PrefabSetter<typeof Tag> | undefined;
    const thrown: unknown[][] = [];
    const Keeps = definePrefab([Tag], {
      init: (p: { v: number }, set) => {
        set(Tag, { v: p.v });
        const stale = kept;
        if (stale === undefined) kept = set;
        else thrown.push(calls.map((call) => thrownBy(() => call(stale))));
      },
    });
    const Actor = defineActor(name, Keeps, () => {});
    await handle.engine.use(Actor._plugin);
    const units = handle.engine.run(() => useActor(Actor));
    const spawned = [1, 2, 3, 4, 5].map((v) => units.spawn({ v }));
    return {
      thrown,
      rows: spawned.map((id) => handle.engine.getComponent(id, Tag)?.v),
      nodes: spawned.map((id) => nodes(handle, id)),
    };
  } finally {
    await handle.dispose();
  }
}

it.runIf(__GWEN_DEV__)("dev: kept set throws in spawns 2 to 5", async () => {
  const run = await keptAcross("light", "p3-stale-set", [(set) => set(Tag, { v: 99 })]);
  expect({ thrown: run.thrown, rows: run.rows }).toEqual({
    thrown: [[STALE], [STALE], [STALE], [STALE]],
    rows: [1, 2, 3, 4, 5],
  });
});

it.runIf(__GWEN_DEV__)("dev: kept at, at3d and row throw", async () => {
  const run = await keptAcross("physics3d", "p3-stale-pose", [
    (set) => set.at(9, 9),
    (set) => set.at3d(9, 9, 9),
    (set) => {
      set.row(Tag).v = 99;
    },
  ]);
  const each = [STALE, STALE, STALE];
  const none = { flat: false, deep: false };
  expect(run).toEqual({
    thrown: [each, each, each, each],
    rows: [1, 2, 3, 4, 5],
    nodes: [none, none, none, none, none],
  });
});

it.runIf(__GWEN_DEV__)("dev: a new run object for each init", () => {
  const Held = definePrefab([Tag], { init: () => {} });
  const seen = [1, 2, 3, 4, 5].map(() => {
    const run = runInit(Held, undefined, "p3-stale-run");
    releaseRun(run);
    return run;
  });
  expect(new Set(seen).size).toBe(5);
});
