/**
 * `set.at3d(x, y, z, rotation)` of a prefab `init`: the 3D pose of an actor spawn, written before
 * the factory, and refused on an engine with no 3D transform. Real WASM.
 */
import { GwenError } from "@gwenjs/schema";
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import type { PrefabSetter, Transform3DHandle } from "../../src/actor/index";
import {
  defineActor,
  definePrefab,
  useActor,
  useChildren,
  useEntityId,
  useTransform3D,
} from "../../src/actor/index";
import type { ChildrenHandle } from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createEngine } from "../../src/engine/engine-factory.js";
import { WasmBridgeImpl } from "../../src/bridge/wasm-bridge.js";
import type { CoreVariant } from "../../src/bridge/wasm-bridge-types.js";
import { nodeArtefactUrls } from "../../src/testing/wasm-artifacts.js";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const IDENTITY = "q=0,0,0,1 s=1,1,1";

const Tag = defineComponent({ name: "P3Pose3dTag", schema: { v: Types.f32 }, defaults: { v: 0 } });

interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

interface Spot {
  x: number;
  y: number;
  z: number;
  q?: Quat;
}

const Placed = definePrefab([Tag], {
  init: (p: Spot, set) => set.at3d(p.x, p.y, p.z, p.q),
});

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine<T>(
  variant: CoreVariant,
  body: (handle: RealEngineHandle) => Promise<T>,
  physicsHz?: number,
): Promise<T> {
  const handle = await createRealEngine({
    variant,
    maxEntities: 64,
    ...(physicsHz === undefined ? {} : { physicsHz }),
  });
  try {
    await handle.advance(0, STEP);
    return await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** Runs `run` and returns the thrown error as text, so that a test can assert it. */
function thrown(run: () => void): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return String(error);
  }
}

/** The code, the first message line and the hint of what `run` throws. */
function refusal(run: () => void): unknown[] {
  try {
    run();
    return ["no throw"];
  } catch (error) {
    if (!(error instanceof GwenError)) return [String(error)];
    return [error.code, error.message.split("\n")[0], error.hint];
  }
}

/** The 2D node of `id` in the transform store: `none` when it has no node. */
function node2(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.has_entity_transform?.(idx) !== true) return "none";
  return `${wasm.get_entity_world_x?.(idx)},${wasm.get_entity_world_y?.(idx)}`;
}

/** The world pose of the 3D node of `id`: `none` when it has no node. It adds nothing. */
function node3(handle: RealEngineHandle, id: EntityId): string {
  const wasm = handle.bridge.engine();
  const idx = entityIndex(id);
  if (wasm.transform3d_has?.(idx) !== true) return "none";
  const ptr = handle.bridge.allocSharedBuffer(40);
  const view = handle.engine.memory.view({
    name: "p3-pose-3d-node",
    type: "f32",
    ptr: () => ptr,
    length: () => 10,
  });
  try {
    wasm.transform3d_read_world?.(idx, ptr);
    const [x, y, z, qx, qy, qz, qw, sx, sy, sz] = view.array;
    return `${x},${y},${z} q=${qx},${qy},${qz},${qw} s=${sx},${sy},${sz}`;
  } finally {
    view.dispose();
    handle.bridge.freeSharedBuffer(ptr, 40);
  }
}

/** What an actor reads through `useTransform3D()`. */
function read(t: Transform3DHandle): string {
  const w = t.world;
  return `${w.x},${w.y},${w.z} q=${w.qx},${w.qy},${w.qz},${w.qw} s=${w.scaleX},${w.scaleY},${w.scaleZ}`;
}

it("read", async () => {
  const seen: string[] = [];
  const Zero = definePrefab([Tag], { init: (_p: void, set) => set.at3d(0, 0, 0) });
  for (const variant of ["light", "physics3d"] as const) {
    await withEngine(variant, async (handle) => {
      const A = defineActor(`p3-3d-read-${variant}`, Placed, () => {
        const id = useEntityId();
        const stored = `${node3(handle, id)} 2d=${node2(handle, id)}`;
        seen.push(`${stored} read ${read(useTransform3D())}`);
      });
      const AtZero = defineActor(`p3-3d-zero-${variant}`, Zero, () => {
        seen.push(node3(handle, useEntityId()));
      });
      await handle.engine.use(A._plugin);
      await handle.engine.use(AtZero._plugin);
      const error = thrown(() =>
        handle.engine.run(() => {
          useActor(A).spawn({ x: 1, y: 2, z: 3 });
          useActor(AtZero).spawn();
        }),
      );
      seen.push(`${variant} ${error}`);
    });
  }
  const one = [`1,2,3 ${IDENTITY} 2d=none read 1,2,3 ${IDENTITY}`, `0,0,0 ${IDENTITY}`] as const;
  expect(seen).toEqual([...one, "light undefined", ...one, "physics3d undefined"]);
});

it("quat", () =>
  withEngine("light", async (handle) => {
    const seen: string[] = [];
    // The quaternion changes after the call: the pose holds what `set.at3d` read.
    const Turned = definePrefab([Tag], {
      init: (p: { q?: Quat }, set) => {
        set.at3d(1, 2, 3, p.q);
        if (p.q) p.q.w = 0;
      },
    });
    const A = defineActor("p3-3d-quat", Turned, () => {
      seen.push(node3(handle, useEntityId()));
    });
    await handle.engine.use(A._plugin);
    const error = thrown(() =>
      handle.engine.run(() => {
        useActor(A).spawn({ q: { x: 0.5, y: 0.5, z: 0.5, w: 0.5 } });
        useActor(A).spawn({});
        useActor(A).spawn({});
      }),
    );
    expect([error, ...seen]).toEqual([
      undefined,
      "1,2,3 q=0.5,0.5,0.5,0.5 s=1,1,1",
      `1,2,3 ${IDENTITY}`,
      `1,2,3 ${IDENTITY}`,
    ]);
  }));

it("last wins", () =>
  withEngine("light", async (handle) => {
    const seen: string[] = [];
    const Both = definePrefab([Tag], {
      init: (p: { last: "2d" | "3d" | "none" }, set) => {
        if (p.last === "2d") {
          set.at3d(3, 4, 5);
          set.at(1, 2);
        }
        if (p.last === "3d") {
          set.at(1, 2);
          set.at3d(3, 4, 5);
        }
      },
    });
    const A = defineActor("p3-3d-last", Both, () => {
      const id = useEntityId();
      seen.push(`2d=${node2(handle, id)} 3d=${node3(handle, id)}`);
    });
    await handle.engine.use(A._plugin);
    const error = thrown(() =>
      handle.engine.run(() => {
        useActor(A).spawn({ last: "2d" });
        useActor(A).spawn({ last: "3d" });
        useActor(A).spawn({ last: "3d" });
        // Both runs of this depth held a 3D pose: none of it stays.
        useActor(A).spawn({ last: "none" });
        useActor(A).spawn({ last: "2d" });
      }),
    );
    expect([error, ...seen]).toEqual([
      undefined,
      "2d=1,2 3d=none",
      `2d=none 3d=3,4,5 ${IDENTITY}`,
      `2d=none 3d=3,4,5 ${IDENTITY}`,
      "2d=none 3d=none",
      "2d=1,2 3d=none",
    ]);
  }));

it("chunk loop", () =>
  withEngine("light", async (handle) => {
    const seen: string[] = [];
    const A = defineActor("p3-3d-loop", Placed, () => {
      seen.push(node3(handle, useEntityId()));
    });
    await handle.engine.use(A._plugin);
    handle.engine.addComponent(handle.engine.createEntity(), Tag, { v: 0 });
    const query = handle.engine.run(() => useQuery([Tag]));
    let error: string | undefined;
    let insideLoop = -1;
    for (const _chunk of query) {
      error = thrown(() =>
        handle.engine.run(() => {
          useActor(A).spawn({ x: 12, y: 13, z: 14, q: { x: 0, y: 0, z: 1, w: 0 } });
          useActor(A).spawn({ x: 21, y: 22, z: 23 });
        }),
      );
      insideLoop = seen.length;
      break;
    }
    expect([error, insideLoop, ...seen]).toEqual([
      undefined,
      0,
      "12,13,14 q=0,0,1,0 s=1,1,1",
      `21,22,23 ${IDENTITY}`,
    ]);
  }));

it("refused", () =>
  withEngine("light", (light) =>
    withEngine("physics2d", async (flat) => {
      const seen: string[] = [];
      let handle = light;
      const A = defineActor("p3-3d-refused", Placed, () => {
        seen.push(node3(handle, useEntityId()));
      });
      await light.engine.use(A._plugin);
      await flat.engine.use(A._plugin);
      const before = flat.engine.getStats().entityCount;
      handle = flat;
      const refused = refusal(() => flat.engine.run(() => useActor(A).spawn({ x: 1, y: 2, z: 3 })));
      const made = flat.engine.getStats().entityCount - before;
      handle = light;
      const error = thrown(() => light.engine.run(() => useActor(A).spawn({ x: 4, y: 5, z: 6 })));
      expect([...refused, made, error, ...seen]).toEqual([
        "CORE:SPAWN_POSE_3D_UNAVAILABLE",
        '[definePrefab()] init of "p3-3d-refused" called set.at3d(x, y, z), and this engine has no 3D transform (variant physics2d).',
        __GWEN_DEV__ ? "Use set.at(x, y, rotation) on a 2D engine." : undefined,
        0,
        undefined,
        `4,5,6 ${IDENTITY}`,
      ]);
    }),
  ));

it("bridge only", async () => {
  const bridge = new WasmBridgeImpl();
  await bridge.init("physics2d", {
    maxEntities: 16,
    ...nodeArtefactUrls("physics2d"),
    wasmInstance: "shared",
  });
  try {
    // No `variant`: the engine says `light`, the bridge it holds is physics2d.
    const engine = await createEngine({ maxEntities: 16, _bridge: bridge });
    try {
      await engine.startExternal();
      const A = defineActor("p3-3d-bridge", Placed, () => {});
      await engine.use(A._plugin);
      const before = engine.getStats().entityCount;
      const [code] = refusal(() => engine.run(() => useActor(A).spawn({ x: 1, y: 2, z: 3 })));
      expect([engine.variant, code, engine.getStats().entityCount - before]).toEqual([
        "light",
        "CORE:SPAWN_POSE_3D_UNAVAILABLE",
        0,
      ]);
    } finally {
      await engine.stop();
    }
  } finally {
    bridge.dispose();
  }
});

it("createEngine without a bridge poses and moves in 3D", async () => {
  const seen: unknown[] = [];
  for (const variant of ["light", "physics2d"] as const) {
    // No `_bridge`: the engine loads the artefacts of `variant` itself, and `stop` disposes them.
    const engine = await createEngine({
      variant,
      maxEntities: 16,
      ...nodeArtefactUrls(variant),
    });
    try {
      await engine.startExternal();
      let children: ChildrenHandle | undefined;
      let transform: Transform3DHandle | undefined;
      const Owner = defineActor("p3-3d-urls-owner", definePrefab([Tag]), () => {
        children = useChildren();
      });
      const A = defineActor("p3-3d-urls", Placed, () => {
        transform = useTransform3D();
      });
      await engine.use(Owner._plugin);
      await engine.use(A._plugin);
      engine.run(() => Owner._plugin.spawn());
      const before = engine.getStats().entityCount;
      const [code] = refusal(() => {
        const child = engine.run(() => children?.add(A, { props: { x: 1, y: 2, z: 3 } }));
        if (child === undefined || transform === undefined) return;
        const posed = read(transform);
        child.moveTo([4, 5, 6]);
        seen.push(posed, read(transform));
      });
      seen.push(variant, code, engine.getStats().entityCount - before);
    } finally {
      await engine.stop();
    }
  }
  expect(seen).toEqual([
    `1,2,3 ${IDENTITY}`,
    `4,5,6 ${IDENTITY}`,
    "light",
    "no throw",
    1,
    "physics2d",
    "CORE:SPAWN_POSE_3D_UNAVAILABLE",
    0,
  ]);
});

it("late call", () =>
  withEngine("light", async (handle) => {
    let kept: PrefabSetter<typeof Tag> | undefined;
    const Keeps = definePrefab([Tag], {
      init: (_p: void, set) => {
        kept = set;
      },
    });
    const A = defineActor("p3-3d-late", Keeps, () => {});
    await handle.engine.use(A._plugin);
    handle.engine.run(() => useActor(A).spawn());
    const [code] = refusal(() => kept?.at3d(1, 2, 3));
    expect(code).toBe("CORE:PREFAB_INIT_ASYNC");
  }));
