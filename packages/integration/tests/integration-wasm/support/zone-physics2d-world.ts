/**
 * A real 2D engine with a streamed `Yard` zone: its bodies, its frames, its contacts. The zone API comes from
 * `#gwen/zone` only. The scenes start through the scene driver fixture (a test may not name `startScenes`).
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
  useTransform,
} from "#gwen/actor";
import { defineComponent, type GwenEngine } from "#gwen/core";
import { defineScene, onEnter, type SceneFactory } from "#gwen/scene";
import { defineZone, useZones } from "#gwen/zone";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p2 from "@gwenjs/physics2d";
import { runScenes } from "../../fixtures/scene-driver/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: p2.Physics2DAPI;
  }
}

const Marker = defineComponent({
  name: "ZonePhysics2dMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

/** What the Yard zone holds: falling boxes, a ball about to touch a ground, or nothing. */
export type Content = "boxes" | "contact" | "empty";

export interface YardOptions {
  readonly content: Content;
  /** The boxes of a `boxes` Yard. */
  readonly boxes?: number;
  readonly gravityY: number;
  /** The Yard scene sleeps (keeps its zones) under a pushed scene. */
  readonly keepAlive?: boolean;
}

export interface Heard {
  readonly frame: number;
  readonly started: boolean;
  readonly a: EntityId;
  readonly b: EntityId;
}

type Streamer = ReturnType<typeof useZones>;

export interface Yard {
  readonly handle: RealEngineHandle;
  readonly engine: GwenEngine;
  readonly physics: p2.Physics2DAPI;
  readonly focus: { x: number };
  /** The bodies of the last load of the zone, in spawn order. */
  readonly ids: EntityId[];
  /** The fixed body of the scene itself (not of the zone). */
  readonly anchors: EntityId[];
  /** Every `physics:collision` contact heard, with the frame it arrived. */
  readonly heard: Heard[];
  readonly errors: unknown[];
  /** Spawn and despawn one box by hand: the control with no zone. */
  readonly boxes: { spawn: () => EntityId; despawn: (id: EntityId) => void };
  frame: number;
}

function noSpawn(): EntityId {
  throw new Error("zone-physics2d: the World scene did not run");
}
function noDespawn(): void {
  throw new Error("zone-physics2d: the World scene did not run");
}

const NEAR = 50;
const FAR = 9000;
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
  const Box = defineActor(`ZpBox${tag}`, Prefab, () => {
    yard.ids.push(useEntityId());
    p2.useDynamicBody();
    p2.useBoxCollider({ w: 50, h: 50 });
  });
  const Ball = defineActor(`ZpBall${tag}`, Prefab, () => {
    yard.ids.push(useEntityId());
    p2.useDynamicBody({ gravityScale: 0 }).setVelocity(0, 10);
    p2.useSphereCollider({ radius: 25 });
  });
  const Ground = defineActor(`ZpGround${tag}`, Prefab, () => {
    yard.ids.push(useEntityId());
    p2.useBoxCollider({ w: 100, h: 2 });
  });
  const Anchor = defineActor(`ZpAnchor${tag}`, Prefab, () => {
    yard.anchors.push(useEntityId());
    useTransform().setPosition(500, 500);
    p2.useBoxCollider({ w: 10, h: 2 });
  });
  const Layout = defineLayout(() => {
    const refs: Record<string, ReturnType<typeof placeActor>> = {};
    if (options.content === "boxes") {
      for (let i = 0; i < (options.boxes ?? 0); i += 1)
        refs[`b${i}`] = placeActor(Box, { at: [10, 0] });
    }
    if (options.content === "contact") {
      refs["ball"] = placeActor(Ball, { at: [10, 0] });
      refs["ground"] = placeActor(Ground, { at: [10, 30] });
    }
    return refs;
  });
  const Yard = defineZone(`Yard${tag}`, {
    area: { x: 0, y: 0, width: 100, height: 100 },
    setup() {
      yard.ids.length = 0;
      if (options.content !== "empty") useLayout(Layout);
    },
  });
  const World = defineScene(
    "World",
    () => {
      const anchor = useActor(Anchor);
      onEnter(() => void anchor.spawn());
      useActor(Ball);
      useActor(Ground);
      const boxes = useActor(Box);
      yard.boxes.spawn = () => yard.engine.run(() => boxes.spawn());
      yard.boxes.despawn = (id) => yard.engine.run(() => boxes.despawn(id));
      stream(
        useZones([Yard], {
          focus: () => ({ x: yard.focus.x, y: 50 }),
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
      await engine.use(Ball._plugin);
      await engine.use(Ground._plugin);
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
    variant: "physics2d",
    maxEntities: 128,
    physicsHz: 60,
    scenes: true,
  });
  let kept = false;
  try {
    await handle.engine.use(p2.Physics2DPlugin({ gravity: { x: 0, y: options.gravityY } }));
    const yard: Yard = {
      handle,
      engine: handle.engine,
      physics: handle.engine.inject("physics2d"),
      focus: { x: FAR },
      ids: [],
      anchors: [],
      heard: [],
      errors: [],
      boxes: { spawn: noSpawn, despawn: noDespawn },
      frame: 0,
    };
    handle.engine.hooks.hook("physics:collision", (contacts) => {
      for (const contact of contacts) {
        yard.heard.push({
          frame: yard.frame,
          started: contact.started,
          a: contact.entityA,
          b: contact.entityB,
        });
      }
    });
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
        if (current === undefined) throw new Error("zone-physics2d: the World scene did not run");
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
  throw new Error(`zone-physics2d: the zone is still ${opened.zones().status(opened.zone)}`);
}

export const arrive = (opened: Opened) => {
  opened.yard.focus.x = NEAR;
  return settle(opened, "active");
};

/** Move the focus away from the zone, with no frame run. */
export function depart(yard: Yard): void {
  yard.focus.x = FAR;
}

export const leave = (opened: Opened) => {
  depart(opened.yard);
  return settle(opened, "unloaded");
};

/** The y of each body of `ids` (NaN for a body that is gone). */
export function heights(yard: Yard, ids: readonly EntityId[]): number[] {
  return ids.map((id) => yard.physics.getPosition(id)?.y ?? Number.NaN);
}

export const entityCount = (yard: Yard): number => yard.engine.getStats().entityCount;

/** WASM memory in 64 KiB pages. NaN when the engine reports none: the tests then fail on `measured`. */
export const pages = (yard: Yard): number =>
  (yard.engine.getStats().wasmMemoryBytes ?? Number.NaN) / 65536;
