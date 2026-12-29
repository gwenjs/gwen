/**
 * One real engine for the first-pose tests: actors spawned through `useActor`, and every picture
 * read in `engine:render` through `transform:2d` or `transform:3d`.
 *
 * A picture is one text: what each followed actor reads, in the order it was first followed.
 * `x,y` with three decimals, `none` when `read` is false. Every 3D actor sits at z = 1: another z
 * is written after the `y`.
 */
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import type { EntityId, GwenSceneNavigator } from "@gwenjs/schema";
import {
  defineActor,
  definePrefab,
  useActor,
  useEntityId,
  useTransform,
  useTransform3D,
} from "#gwen/actor";
import type { GwenEngine } from "#gwen/core";
import { onUpdate } from "#gwen/system";

/** The dev swap of a scene: a test may not name `@gwenjs/core/hmr`, a fixture may. */
export { hotReplaceScene } from "@gwenjs/core/hmr";

export type Dim = "2d" | "3d";

/** What a spawn can add to its place: a speed along x, in units per second, or a parent. */
export interface Extra {
  readonly speed?: number;
  readonly parent?: EntityId;
}

interface Props extends Extra {
  readonly x: number;
  readonly y: number;
}

interface Api {
  readonly id: EntityId;
  moveTo(x: number, y: number): void;
}

/** A speed moves the actor by `speed * dt` in each update it runs. */
function drive(props: Props, moveTo: Api["moveTo"]): void {
  const { speed } = props;
  if (speed === undefined) return;
  let x = props.x;
  onUpdate((dt) => {
    x += speed * dt;
    moveTo(x, props.y);
  });
}

const Flat = defineActor("first-pose-2d", definePrefab([]), (props: Props): Api => {
  const at = useTransform();
  at.setPosition(props.x, props.y);
  if (props.parent !== undefined) at.setParent(props.parent);
  const moveTo = (x: number, y: number): void => at.setPosition(x, y);
  drive(props, moveTo);
  return { id: useEntityId(), moveTo };
});

const Solid = defineActor("first-pose-3d", definePrefab([]), (props: Props): Api => {
  const at = useTransform3D();
  at.setPosition(props.x, props.y, 1);
  const moveTo = (x: number, y: number): void => at.setPosition(x, y, 1);
  drive(props, moveTo);
  return { id: useEntityId(), moveTo };
});

/** A 3D child: its node comes from the place of the spawn, and no `useTransform3D` replaces it. */
const SolidChild = defineActor(
  "first-pose-3d-child",
  definePrefab([], { init: (props: Props, set) => set.at3d(props.x, props.y, 0) }),
  (_props: Props) => ({ id: useEntityId() }),
);

const Bare = defineActor("first-pose-bare", definePrefab([]), () => ({}));

interface Probe {
  readonly counts: Record<string, number>;
  readonly reset: () => void;
  readonly restore: () => void;
}

/**
 * Wraps every function of the live Engine prototype and counts the calls by export name, as
 * `probeExports` of the core test `query-crossing-per-frame` does.
 */
function probeExports(handle: RealEngineHandle): Probe {
  const proto: unknown = Object.getPrototypeOf(handle.bridge.engine());
  if (typeof proto !== "object" || proto === null) {
    throw new TypeError("the wasm engine has no prototype");
  }
  const counts: Record<string, number> = {};
  const originals = new Map<string, PropertyDescriptor>();
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (name === "constructor") continue;
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    const original: unknown = descriptor?.value;
    if (descriptor === undefined || typeof original !== "function") continue;
    originals.set(name, descriptor);
    Object.defineProperty(proto, name, {
      ...descriptor,
      value(this: object, ...args: unknown[]): unknown {
        counts[name] = (counts[name] ?? 0) + 1;
        const result: unknown = original.apply(this, args);
        return result;
      },
    });
  }
  return {
    counts,
    reset(): void {
      for (const name of Object.keys(counts)) delete counts[name];
    },
    restore(): void {
      for (const [name, descriptor] of originals) Object.defineProperty(proto, name, descriptor);
    },
  };
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

function text(x: number, y: number, z: number): string {
  return `${round(x)},${round(y)}${z === 1 ? "" : `,${round(z)}`}`;
}

/** `track` of one engine and dimension: it returns the read of the new ref, as text. */
function tracker(engine: GwenEngine, dim: Dim) {
  if (dim === "2d") {
    const reader = engine.inject("transform:2d");
    const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    return {
      has: (id: EntityId): boolean => reader.has(id),
      track: (id: EntityId): (() => string) => {
        const ref = reader.track(id);
        return () => (reader.read(ref, out) ? text(out.x, out.y, 1) : "none");
      },
    };
  }
  const reader = engine.inject("transform:3d");
  const out = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, scaleX: 1, scaleY: 1, scaleZ: 1 };
  return {
    has: (id: EntityId): boolean => reader.has(id),
    track: (id: EntityId): (() => string) => {
      const ref = reader.track(id);
      return () => (reader.read(ref, out) ? text(out.x, out.y, out.z) : "none");
    },
  };
}

export async function openRig(dim: Dim, physicsHz: number, fps = 60) {
  const handle: RealEngineHandle = await createRealEngine({
    variant: "light",
    maxEntities: 32,
    physicsHz,
    scenes: true,
  });
  const { engine } = handle;
  for (const actor of [Flat, Solid, SolidChild, Bare]) await engine.use(actor._plugin);
  await engine.startExternal();
  const flat = engine.run(() => useActor(Flat));
  const solid = engine.run(() => useActor(Solid));
  const child = engine.run(() => useActor(SolidChild));
  const bare = engine.run(() => useActor(Bare));
  const bodies = dim === "2d" ? flat : solid;
  const reader = tracker(engine, dim);

  const eyes = new Map<string, () => string>();
  const pictures: string[] = [];
  /** Per picture: the fixed steps of its frame at `physicsHz > 0`, else the dt of its update. */
  const clock: number[] = [];
  let updateDt = 0;
  let around: { before(): void; after(): void } | undefined;
  engine.hooks.hook("engine:update", (dt) => {
    updateDt = dt;
  });
  engine.hooks.hook("engine:render", () => {
    if (eyes.size === 0) return;
    around?.before();
    pictures.push(Array.from(eyes.values(), (read) => read()).join(" "));
    around?.after();
    clock.push(physicsHz > 0 ? engine.frame.steps : updateDt);
  });

  const frames = async (count: number): Promise<void> => {
    for (let frame = 0; frame < count; frame += 1) await engine.advance(1 / fps);
  };

  return {
    engine,
    pictures,
    clock,
    frames,
    has: reader.has,
    probeExports: (): Probe => probeExports(handle),
    spawn(x: number, y: number, extra: Extra = {}): EntityId {
      if (dim === "3d" && extra.parent !== undefined) {
        return child.spawn({ x, y }, { parent: { entityId: extra.parent } });
      }
      return bodies.spawn({ x, y, ...extra });
    },
    spawnBare: (): EntityId => bare.spawn(),
    despawn: (id: EntityId): void => bodies.despawn(id),
    move(id: EntityId, x: number, y: number): void {
      const api = bodies.getAll().find((actor) => actor.id === id);
      if (api === undefined) throw new Error("no live actor to move");
      api.moveTo(x, y);
    },
    /** Read `id` under `name` on every picture from now on. */
    follow(name: string, id: EntityId): void {
      eyes.set(name, reader.track(id));
    },
    /** Run `body` before and after the reads of each picture. */
    wrapReads(hooks: { before(): void; after(): void }): void {
      around = hooks;
    },
    /** Advance to the next `engine:update` and run `body` in it. That frame is pictured. */
    async inUpdate(body: () => void): Promise<void> {
      let ran = false;
      let failure: { error: unknown } | undefined;
      const off = engine.hooks.hook("engine:update", () => {
        off();
        ran = true;
        try {
          body();
        } catch (error) {
          failure = { error };
        }
      });
      for (let frame = 0; frame < 8 && !ran; frame += 1) await frames(1);
      if (failure !== undefined) throw failure.error;
      if (!ran) throw new Error("no engine:update in 8 frames");
    },
    navigator(): GwenSceneNavigator {
      const scenes = engine.tryInject("scenes");
      if (scenes === undefined) throw new Error("no scenes navigator was provided");
      return scenes;
    },
    dispose: (): Promise<void> => handle.dispose(),
  };
}

export type Rig = Awaited<ReturnType<typeof openRig>>;
