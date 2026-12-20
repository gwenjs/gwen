/**
 * A real 3D engine with a streamed `Yard` zone: its bodies, its frames. The zone API comes from `#gwen/zone` only.
 * The zone sits at x = ZX, z = ZZ (off z = 0); the focus carries z in its `y`, and the zone measures `hypot(x, z)`.
 * The scenes start through the scene driver fixture (a test may not name `startScenes`).
 */
import { Types, type EntityId } from "@gwenjs/schema";
import {
  defineActor,
  defineLayout,
  definePrefab,
  placeActor,
  useActor,
  useEntityId,
  useLayout,
} from "#gwen/actor";
import { defineComponent, type GwenEngine } from "#gwen/core";
import { defineScene, onEnter, type SceneFactory } from "#gwen/scene";
import { defineZone, useZones } from "#gwen/zone";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p3 from "@gwenjs/physics3d";
import { runScenes } from "../../fixtures/scene-driver/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: p3.Physics3DAPI;
  }
}

const Marker = defineComponent({
  name: "ZonePhysics3dMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

/** What the Yard zone holds: falling boxes or nothing. */
export type Content = "boxes" | "empty";

export interface YardOptions {
  readonly content: Content;
  /** The boxes of a `boxes` Yard. */
  readonly boxes?: number;
  readonly gravityY: number;
  /** The Yard scene sleeps (keeps its zones) under a pushed scene. */
  readonly keepAlive?: boolean;
}

type Streamer = ReturnType<typeof useZones>;

export interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Yard {
  readonly handle: RealEngineHandle;
  readonly engine: GwenEngine;
  readonly physics: p3.Physics3DAPI;
  /** The focus: `y` carries the z of the world. */
  readonly focus: { x: number; y: number };
  /** The bodies of the last load of the zone, in spawn order. */
  readonly ids: EntityId[];
  /** The fixed body of the scene itself (not of the zone). */
  readonly anchors: EntityId[];
  readonly errors: unknown[];
  /** Spawn and despawn one box by hand: the control with no zone. */
  readonly boxes: { spawn: () => EntityId; despawn: (id: EntityId) => void };
  frame: number;
}

function noSpawn(): EntityId {
  throw new Error("zone-physics3d: the World scene did not run");
}
function noDespawn(): void {
  throw new Error("zone-physics3d: the World scene did not run");
}

/** The 3D position of the zone: `x` and `z`. */
export const ZX = 10;
export const ZZ = 400;
/** Near the zone, then far from it by z only: this point is inside the 2D box of the zone (0..100 on x and y). */
const NEAR = { x: ZX + 10, y: ZZ };
const FAR = { x: 50, y: 50 };
const opened: Yard[] = [];
let counter = 0;

export async function closeYards(): Promise<void> {
  for (const yard of opened.splice(0)) await yard.handle.dispose();
}

/** The scene factories of a Yard: the world (with the zone), a plain dungeon and a modal pause. */
function scenesOf(
  yard: Yard,
  options: YardOptions,
  tag: string,
  stream: (streamer: Streamer) => void,
): { scenes: SceneFactory[]; install(engine: GwenEngine): Promise<void> } {
  /** The boxes of a round stand 3 apart on x, from the first one. */
  let placed = 0;
  const Box = defineActor(`ZpBox${tag}`, Prefab, () => {
    yard.ids.push(useEntityId());
    p3.useDynamicBody({ initialPosition: { x: ZX + 3 * (placed % 6), y: 50, z: ZZ } });
    placed += 1;
    p3.useBoxCollider({ w: 1, h: 1, d: 1 });
  });
  const Anchor = defineActor(`ZpAnchor${tag}`, Prefab, () => {
    yard.anchors.push(useEntityId());
    p3.useStaticBody();
    p3.useBoxCollider({ w: 10, h: 2, d: 10 });
  });
  const Layout = defineLayout(() => {
    const refs: Record<string, ReturnType<typeof placeActor>> = {};
    for (let i = 0; i < (options.boxes ?? 0); i += 1) refs[`b${i}`] = placeActor(Box);
    return refs;
  });
  const Yard = defineZone(`Yard${tag}`, {
    area: { x: 0, y: 0, width: 100, height: 100 },
    distance: (focus) => Math.hypot(focus.x - ZX, focus.y - ZZ),
    setup() {
      yard.ids.length = 0;
      placed = 0;
      if (options.content !== "empty") useLayout(Layout);
    },
  });
  const World = defineScene(
    "World",
    () => {
      const anchor = useActor(Anchor);
      onEnter(() => void anchor.spawn());
      const boxes = useActor(Box);
      yard.boxes.spawn = () => yard.engine.run(() => boxes.spawn());
      yard.boxes.despawn = (id) => yard.engine.run(() => boxes.despawn(id));
      stream(
        useZones([Yard], {
          focus: () => ({ x: yard.focus.x, y: yard.focus.y }),
          loadDistance: 20,
          unloadDistance: 60,
          chunkSize: 4,
        }),
      );
    },
    { keepAlive: options.keepAlive === true },
  );
  return {
    scenes: [
      World,
      defineScene("Dungeon", () => {}),
      defineScene("Pause", () => {}, { overlay: "modal" }),
    ],
    async install(engine) {
      await engine.use(Box._plugin);
      await engine.use(Anchor._plugin);
    },
  };
}

export interface Opened {
  readonly yard: Yard;
  /** The streamer of the World scene as it runs now. */
  zones(): Streamer;
  /** The name of the zone. */
  readonly zone: string;
}

/** Start a Yard world with the focus far from the zone: nothing of the zone exists yet. */
export async function openYard(options: YardOptions): Promise<Opened> {
  counter += 1;
  const tag = String(counter);
  const handle = await createRealEngine({
    variant: "physics3d",
    maxEntities: 128,
    physicsHz: 60,
    scenes: true,
  });
  let kept = false;
  try {
    await handle.engine.use(
      p3.Physics3DPlugin({ gravity: { x: 0, y: options.gravityY, z: 0 }, maxEntities: 128 }),
    );
    const yard: Yard = {
      handle,
      engine: handle.engine,
      physics: handle.engine.inject("physics3d"),
      focus: { ...FAR },
      ids: [],
      anchors: [],
      errors: [],
      boxes: { spawn: noSpawn, despawn: noDespawn },
      frame: 0,
    };
    handle.engine.hooks.hook("engine:error", (error) => void yard.errors.push(error));
    let current: Streamer | undefined;
    const world = scenesOf(yard, options, tag, (streamer) => void (current = streamer));
    await world.install(handle.engine);
    await runScenes(handle.engine, world.scenes, "World");
    opened.push(yard);
    kept = true;
    return {
      yard,
      zones() {
        if (current === undefined) throw new Error("zone-physics3d: the World scene did not run");
        return current;
      },
      zone: `Yard${tag}`,
    };
  } finally {
    if (!kept) await handle.dispose();
  }
}

export async function frames(yard: Yard, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    yard.frame += 1;
    await yard.handle.advance(1, 1 / 60);
  }
}

/** Run frames until the zone is `active` (near) or `unloaded` (far); at most 30. */
export async function settle(opened: Opened, status: "active" | "unloaded"): Promise<void> {
  for (let i = 0; i < 30; i += 1) {
    if (opened.zones().status(opened.zone) === status) return;
    await frames(opened.yard, 1);
  }
  throw new Error(`zone-physics3d: the zone is still ${opened.zones().status(opened.zone)}`);
}

export const arrive = (opened: Opened) => {
  opened.yard.focus.x = NEAR.x;
  opened.yard.focus.y = NEAR.y;
  return settle(opened, "active");
};

export const leave = (opened: Opened) => {
  opened.yard.focus.x = FAR.x;
  opened.yard.focus.y = FAR.y;
  return settle(opened, "unloaded");
};

/** The position of each body of `ids` (NaN on every axis for a body that is gone). */
export function positions(yard: Yard, ids: readonly EntityId[]): Point[] {
  return ids.map((id) => {
    const at = yard.physics.getBodyState(id)?.position;
    return { x: at?.x ?? Number.NaN, y: at?.y ?? Number.NaN, z: at?.z ?? Number.NaN };
  });
}

/** The move of each body from `before` to `after`, axis by axis. */
export function moves(before: readonly Point[], after: readonly Point[]): Point[] {
  return after.map((now, index) => {
    const was = before[index];
    return {
      x: now.x - (was?.x ?? Number.NaN),
      y: now.y - (was?.y ?? Number.NaN),
      z: now.z - (was?.z ?? Number.NaN),
    };
  });
}

export const entityCount = (yard: Yard): number => yard.engine.getStats().entityCount;

/** WASM memory in 64 KiB pages. NaN when the engine reports none: the tests then fail on `measured`. */
export const pages = (yard: Yard): number =>
  (yard.engine.getStats().wasmMemoryBytes ?? Number.NaN) / 65536;
