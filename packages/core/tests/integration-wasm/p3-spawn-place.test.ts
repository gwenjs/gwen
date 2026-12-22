/**
 * `ActorHandle.spawn` and `PrefabHandle.spawn` take an optional `SpawnPlace`, written after the
 * rows and before the factory. A lone argument is the props when the actor or prefab takes some,
 * else the place. Real WASM, public API only.
 */
import { expect, it } from "vitest";
import { GwenError, type SpawnPlace } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import {
  defineActor,
  definePrefab,
  useActor,
  useEntityId,
  usePrefab,
  useTransform,
} from "../../src/actor/index";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Tag = defineComponent({ name: "P3PlaceTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Plain = definePrefab([Tag]);

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** The local 2D node of `id`: `none` when it has no node. */
function node(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_local_x?.(idx)},${wasm.get_entity_local_y?.(idx)} r=${wasm.get_entity_local_rotation?.(idx)}`;
}

/** The world position of `id`, as of the last frame. */
function world(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  return `${wasm.get_entity_world_x?.(idx)},${wasm.get_entity_world_y?.(idx)}`;
}

/** The error code of `run`, or `undefined` when it does not throw. */
function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
}

/** A destroyed entity: the next entity takes its index, so it is a self-parent. */
function staleParent(handle: RealEngineHandle): { entityId: EntityId } {
  const entityId = handle.engine.createEntity();
  handle.engine.destroyEntity(entityId);
  return { entityId };
}

it("props", () =>
  withEngine(async (handle) => {
    const got: unknown[] = [];
    const Bullet = definePrefab([Tag], {
      init: (p: { dmg: number }, set) => {
        got.push(p);
        set(Tag, { v: p.dmg });
      },
    });
    const Shot = defineActor("p3-place-props", Bullet, () => {
      const { x, y, rotation } = useTransform().worldRaw;
      got.push(`factory ${x},${y} r=${rotation}`);
    });
    await handle.engine.use(Shot._plugin);
    handle.engine.run(() => useActor(Shot).spawn({ dmg: 2 }, { at: [10, 20], rotation: 0.5 }));
    expect(got).toEqual([{ dmg: 2 }, "factory 10,20 r=0.5"]);
  }));

it("void", () =>
  withEngine(async (handle) => {
    const Posed = definePrefab([Tag], { init: (_: void, set) => set.at(1, 2) });
    const PosedDmg = definePrefab([Tag], { init: (_: { dmg: number }, set) => set.at(1, 2) });
    const Dmg = definePrefab([Tag], { init: (p: { dmg: number }, set) => set(Tag, { v: p.dmg }) });
    const Unit = defineActor("p3-place-void", Plain, () => {});
    const At = defineActor("p3-place-void-at", Posed, () => {});
    const AtDmg = defineActor("p3-place-void-at-dmg", PosedDmg, () => {});
    const Loose = defineActor("p3-place-void-dmg", Dmg, () => {});
    for (const actor of [Unit, At, AtDmg, Loose]) await handle.engine.use(actor._plugin);
    const nodes = handle.engine.run(() =>
      [
        useActor(Unit).spawn({ at: [3, 4] }),
        useActor(Unit).spawn(),
        useActor(Unit).spawn({}),
        useActor(At).spawn(undefined, { rotation: 0.5 }),
        useActor(AtDmg).spawn({ dmg: 1 }, {}),
        useActor(Loose).spawn({ dmg: 1 }, {}),
      ].map((id) => node(handle, id)),
    );
    expect(nodes).toEqual(["3,4 r=0", "none", "0,0 r=0", "1,2 r=0.5", "1,2 r=0", "0,0 r=0"]);
  }));

it("transform", () =>
  withEngine(async (handle) => {
    const seen: string[] = [];
    const Unit = defineActor("p3-place-transform", Plain, () => {});
    const Reader = defineActor("p3-place-loop", Plain, () => {
      const { x, y } = useTransform().worldRaw;
      seen.push(`${x},${y}`);
    });
    for (const actor of [Unit, Reader]) await handle.engine.use(actor._plugin);
    const [scaled, moved] = handle.engine.run(() => {
      const units = useActor(Unit);
      const wide = units.spawn({ at: [0, 0], scale: [2, 3] });
      const far = units.spawn({ at: [100, 0] });
      return [
        // A child at 1,1 reads the scale of its parent as its world position.
        units.spawn({ at: [1, 1], parent: { entityId: wide } }),
        units.spawn({ at: [1, 2], parent: { entityId: far } }),
      ];
    });
    await handle.advance(1, STEP);
    handle.engine.addComponent(handle.engine.createEntity(), Tag, { v: 0 });
    const query = handle.engine.run(() => useQuery([Tag]));
    let insideLoop = -1;
    for (const _chunk of query) {
      handle.engine.run(() => useActor(Reader).spawn({ at: [5, 6] }));
      insideLoop = seen.length;
      break;
    }
    expect([world(handle, scaled), world(handle, moved), insideLoop, ...seen]).toEqual([
      "2,3",
      "101,2",
      0,
      "5,6",
    ]);
  }));

it("prefab", () =>
  withEngine((first) =>
    withEngine(async (second) => {
      const got: unknown[] = [];
      const Bullet = definePrefab([Tag], {
        init: (p: { dmg: number }) => {
          got.push(p);
        },
      });
      const placed = first.engine.run(() =>
        node(first, usePrefab(Bullet).spawn({ dmg: 2 }, { at: [7, 8] })),
      );
      const lone = first.engine.run(() => node(first, usePrefab(Plain).spawn({ at: [3, 4] })));
      const place: SpawnPlace = { at: [9, 9] };
      const shared = [first, second].map((handle) =>
        handle.engine.run(() => node(handle, usePrefab(Plain).spawn(place))),
      );
      expect([got, placed, lone, shared, place]).toEqual([
        [{ dmg: 2 }],
        "7,8 r=0",
        "3,4 r=0",
        ["9,9 r=0", "9,9 r=0"],
        { at: [9, 9] },
      ]);
    }),
  ));

it("overloads", () =>
  withEngine(async (handle) => {
    const got: unknown[] = [];
    const see = (props?: unknown): void => {
      got.push(props);
    };
    const Dmg = definePrefab([Tag], { init: (p: { dmg: number }, set) => set(Tag, { v: p.dmg }) });
    const Bare = definePrefab([Tag], { init: (_: void) => {} });
    const unnamedInit = defineActor(Dmg, (p: { dmg: number }) => see(p));
    const namedInit = defineActor("p3-place-o2", Dmg, (p: { dmg: number }) => see(p));
    const unnamedVoid = defineActor(Plain, () => see("void"));
    const namedVoid = defineActor("p3-place-o4", Plain, () => see("void"));
    const unnamedProps = defineActor(Plain, (p: { scale: number }) => see(p));
    const namedProps = defineActor("p3-place-o6", Plain, (p: { hp: number }) => see(p));
    const initNoParam = defineActor(Dmg, () => see("no param"));
    const bareInit = defineActor("p3-place-o8", Bare, () => see("bare"));
    const defaulted = defineActor(Plain, (p = 1) => see(p));
    const optional = defineActor("p3-place-o10", Plain, (p?: number) => see(p));
    const actors = [
      unnamedInit,
      namedInit,
      unnamedVoid,
      namedVoid,
      unnamedProps,
      namedProps,
      initNoParam,
      bareInit,
      defaulted,
      optional,
    ];
    for (const actor of actors) await handle.engine.use(actor._plugin);
    const nodes = handle.engine.run(() =>
      [
        useActor(unnamedInit).spawn({ dmg: 1 }),
        useActor(namedInit).spawn({ dmg: 2 }),
        useActor(unnamedVoid).spawn({ at: [1, 2] }),
        useActor(namedVoid).spawn({ at: [3, 4] }),
        useActor(unnamedProps).spawn({ scale: 2 }),
        useActor(namedProps).spawn({ hp: 1 }),
        useActor(initNoParam).spawn({ dmg: 3 }),
        useActor(bareInit).spawn(undefined, { at: [5, 6] }),
        useActor(defaulted).spawn({ at: [7, 8] }),
        // TypeScript infers void props for `p?`, the runtime sees one parameter: props.
        useActor(optional).spawn({ at: [9, 10] }),
      ].map((id) => node(handle, id)),
    );
    expect([nodes, got]).toEqual([
      ["none", "none", "1,2 r=0", "3,4 r=0", "none", "none", "none", "5,6 r=0", "7,8 r=0", "none"],
      [
        { dmg: 1 },
        { dmg: 2 },
        "void",
        "void",
        { scale: 2 },
        { hp: 1 },
        "no param",
        "bare",
        1,
        { at: [9, 10] },
      ],
    ]);
  }));

it("typed", () =>
  withEngine(async (handle) => {
    const got: unknown[] = [];
    const Old = defineActor<{ hp: number }, void>("p3-place-typed", Plain, () => {});
    await handle.engine.use(Old._plugin);
    const nodes = handle.engine.run(() =>
      [useActor(Old).spawn({ hp: 1 }), useActor(Old).spawn({ hp: 2 }, { at: [3, 4] })].map((id) =>
        node(handle, id),
      ),
    );
    // A hot swap exists in a dev build only.
    if (__GWEN_DEV__) {
      await hotReplaceActor(
        Old,
        defineActor("p3-place-typed", Plain, (p: { hp: number }) => {
          got.push(p);
        }),
      );
    }
    expect([nodes, got]).toEqual([["none", "3,4 r=0"], __GWEN_DEV__ ? [{ hp: 1 }, { hp: 2 }] : []]);
  }));

it.runIf(__GWEN_DEV__)("hot swap", () =>
  withEngine(async (handle) => {
    const got: unknown[] = [];
    const Old = defineActor("p3-place-swap", Plain, () => {});
    await handle.engine.use(Old._plugin);
    const units = handle.engine.run(() => useActor(Old));
    const before = node(handle, units.spawn({ at: [3, 4] }));
    const WithInit = definePrefab([Tag], {
      init: (p: unknown) => {
        got.push(p);
      },
    });
    await hotReplaceActor(
      Old,
      defineActor("p3-place-swap", WithInit, () => {}),
    );
    const after = node(handle, units.spawn({ at: [5, 6] }));
    expect([before, after, got]).toEqual(["3,4 r=0", "none", [{ at: [5, 6] }]]);
  }),
);

it("parent", () =>
  withEngine(async (handle) => {
    let runs = 0;
    const Unit = defineActor("p3-place-parent", Plain, () => {
      runs += 1;
    });
    await handle.engine.use(Unit._plugin);
    // A copy of the plugin has no placer: it is placed after its spawn.
    const copy = { ...Unit, _plugin: { ...Unit._plugin } };
    const count = (): number => handle.engine.getStats().entityCount;

    const before = count();
    const parent = staleParent(handle);
    const refused = codeOf(() => handle.engine.run(() => useActor(Unit).spawn({ parent })));
    const placer = [refused, runs, count() - before];

    const placed = handle.engine.run(() => node(handle, useActor(copy).spawn({ at: [3, 4] })));
    const held = [count(), Unit._instances.size];
    const late = staleParent(handle);
    const bad = codeOf(() => handle.engine.run(() => useActor(copy).spawn({ parent: late })));
    const noPlacer = [placed, bad, count() - (held[0] ?? 0), Unit._instances.size - (held[1] ?? 0)];

    expect([placer, noPlacer]).toEqual([
      ["CORE:INVALID_PARENT", 0, 0],
      ["3,4 r=0", "CORE:INVALID_PARENT", 0, 0],
    ]);
  }));
