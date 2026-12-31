/** @file useJoint() — a 2D joint between the bodies of two entities. */
import { onDestroy, onDisable, onFactoryEnd, tryUseEntityId } from "#gwen/actor";
import { useEngine } from "#gwen/core";
import { ownsBody } from "@gwenjs/physics-core";
import { entityGeneration, entityIndex, GwenError, type EntityId } from "@gwenjs/schema";
import { usePhysics2D } from "../composables";
import { Physics2DErrorCodes } from "../errors";
import { guard } from "../plugin/entity-owner";
import { failExport, noBodyError } from "../plugin/wasm-errors";
import type { UseJointHandle, UseJointOpts } from "../types/joints";
import { seamOf, viewOf } from "./cast-ray";

const KINDS = { fixed: 0, revolute: 1, prismatic: 2, distance: 3, spring: 4 } as const;
/** The `change` of `physics_change_joint`: the two motors are the last. */
const CHANGE = { remove: 0, enable: 1, disable: 2, velocity: 3, position: 4 } as const;
/** `MAX_WORLD_EXTENT` of the core: the largest number a joint or its motor takes. */
const MAX_EXTENT = 1e7;
const FREE: readonly [number, number] = [-Infinity, Infinity];

/**
 * The 8 words of `physics_add_joint`: the anchors, then the numbers of the kind. Each number of the
 * caller is read here, before the first write: a getter may cast, in the query words.
 */
function wordsOf(options: UseJointOpts): Float32Array {
  const words = new Float32Array(8);
  const a = options.anchorA;
  const b = options.anchorB;
  words.set([a?.x ?? 0, a?.y ?? 0, b?.x ?? 0, b?.y ?? 0]);
  switch (options.type) {
    case "revolute":
      words.set(options.limits ?? FREE, 4);
      break;
    case "prismatic": {
      const axis = options.axis;
      words.set(axis === undefined ? [0, 1] : [axis.x ?? 0, axis.y ?? 0], 4);
      words.set(options.limits ?? FREE, 6);
      break;
    }
    case "distance":
      words[4] = options.maxLength;
      break;
    case "spring":
      words.set([options.restLength, options.stiffness, options.damping], 4);
  }
  return words;
}

/** A motor word the core takes: `min` is 0 for a force, a stiffness or a damping. */
const fits = (words: Float32Array, at: number, min: number): boolean =>
  (words[at] ?? 0) >= min && (words[at] ?? 0) <= MAX_EXTENT;

/**
 * Joins two bodies with a 2D joint. It goes when either body is destroyed or released, or a body
 * handle calls `disable()`: `enable()` does not bring it back.
 *
 * In a `defineActor()` factory, it is made when the factory ends, gives the actor no body, goes
 * when that actor ends or is released, and a pool reuse makes it again unless a body is gone.
 * Elsewhere, the `enter` and `exit` of a state too, it is made at once, and nothing makes it again.
 * One made in an `enter`: `dispose()` it in `exit`, else each entry adds one more joint, until one
 * of its bodies goes.
 *
 * @throws {GwenError} `PHYSICS2D:STALE_ENTITY` (dead entity), `BODY_NOT_FOUND` (no body) or
 * `INVALID_QUERY` (refused number, the same body twice). In a factory, the spawn throws.
 *
 * @example
 * ```typescript
 * const hinge = useJoint({ type: "revolute", bodyA: frame, bodyB: self, limits: [0, 1.5] })
 * hinge.setMotorVelocity(2, 500)
 * ```
 */
export function useJoint(options: UseJointOpts): UseJointHandle {
  const physics = usePhysics2D();
  const seam = seamOf(physics);
  const { st, surface } = seam;
  const engine = useEngine("useJoint");
  /** The actor that runs, in its factory or in a state: it may be neither body. */
  const owner = tryUseEntityId();
  let finish = (): void => {};
  /** A factory is running: it declares the joint. */
  const declared = owner !== undefined && onFactoryEnd(() => finish());
  const { bodyA, bodyB } = options;
  const kind = KINDS[options.type];
  const words = wordsOf(options);

  let id = 0;
  // A number of a call goes to a typed array at once: passed on to a function, it can be boxed.
  const next = new Float32Array(3);
  const numbers = new Float32Array(3);
  let motor = 0;
  let off = false;
  let over = false; // Disposed, or the declaring actor ended.
  let unwatch: (() => void) | undefined;

  const write = (memory: WebAssembly.Memory, values: Float32Array): void => {
    const at = surface.exports.physics_get_query_buffer_ptr() >>> 0;
    const view = viewOf(seam, memory.buffer);
    for (let i = 0; i < values.length; i++) view.setFloat32(at + 4 * i, values[i] ?? 0, true);
  };

  /** Tells the joint in the world. The core leaves a gone one alone. */
  const change = (code: number): void => {
    const memory = surface.memory;
    if (id === 0 || memory === null || st.currentEngine === null) return;
    try {
      if (code >= CHANGE.velocity) write(memory, numbers);
      surface.exports.physics_change_joint(id, code);
    } catch (err) {
      failExport(st, "physics_change_joint", err);
    }
  };

  /** Removes the joint, if any: the handle keeps what it was told. */
  const drop = (): void => {
    change(CHANGE.remove);
    id = 0;
    unwatch?.();
    unwatch = undefined;
  };

  // A released body is only frozen: its joint is removed here, so no later life has it.
  const watch = (): void => {
    const gone = (entity: bigint): void => {
      if (entity === bodyA || entity === bodyB) drop();
    };
    const stops = [
      engine.hooks.hook("actor:disable", gone),
      engine.hooks.hook("entity:destroy", gone),
    ];
    unwatch = () => stops.forEach((stop) => stop());
  };

  const make = (): void => {
    const a = guard(st, bodyA, "useJoint");
    const b = guard(st, bodyB, "useJoint");
    if (a === undefined || b === undefined) throw noBodyError("useJoint");
    const memory = surface.memory;
    if (memory === null) return;
    try {
      write(memory, words);
      id = surface.exports.physics_add_joint(kind, a, b) >>> 0;
    } catch (err) {
      failExport(st, "physics_add_joint", err);
    }
    watch();
    if (motor !== 0) change(motor);
    if (off) change(CHANGE.disable);
  };

  const drive = (code: number): void => {
    if (over || st.currentEngine === null) return;
    // A kept number is checked here: no joint may be there to refuse it.
    const taken = fits(next, 0, -MAX_EXTENT) && fits(next, 1, 0) && fits(next, 2, 0);
    if (declared && !taken) {
      throw new GwenError(Physics2DErrorCodes.INVALID_QUERY, "useJoint: a refused motor number.");
    }
    numbers.set(next);
    motor = code;
    change(code);
  };

  const dispose = (): void => {
    over = true;
    drop(); // A second call finds nothing to remove.
  };

  const handle: UseJointHandle = {
    get id() {
      return id;
    },
    setMotorVelocity(velocity, maxForce) {
      next[0] = velocity;
      next[1] = maxForce;
      next[2] = 0;
      drive(CHANGE.velocity);
    },
    setMotorPosition(target, stiffness, damping) {
      next[0] = target;
      next[1] = stiffness;
      next[2] = damping;
      drive(CHANGE.position);
    },
    setEnabled(enabled) {
      off = !enabled;
      change(off ? CHANGE.disable : CHANGE.enable);
    },
    dispose,
  };

  if (owner === undefined || !declared) {
    make();
    return handle;
  }

  const bridge = engine.tryInject("wasm:bridge");
  const dormant = (entity: EntityId): boolean =>
    bridge?.isEntityDormant(entityIndex(entity), entityGeneration(entity)) === true;
  const stands = (entity: EntityId): boolean => ownsBody(st, entity) && !dormant(entity);
  /** A later life: no joint, and no error, when a body of it is destroyed, released or disabled. */
  const remake = (): void => {
    if (over || id !== 0 || st.currentEngine === null) return;
    if (stands(bodyA) && stands(bodyB)) make();
  };
  let stopWake: (() => void) | undefined;
  // After every `onEnable`, so after a body is built again: a joint made before that is gone.
  const stopEnable = engine.hooks.hook("actor:enable", (entity) => {
    if (entity !== owner && (id === 0 || (entity !== bodyA && entity !== bodyB))) return;
    drop();
    remake();
  });
  onDisable(drop);
  onDestroy(() => {
    dispose();
    stopEnable();
    stopWake?.();
  });
  finish = () => {
    if (over) return;
    if (!dormant(owner)) return make();
    // A hot swap of a dormant actor. A record still here wakes after this hook: it builds now.
    const record = st.pending.get(owner);
    stopWake = engine.hooks.hook("scene:wake", (_scene, woke) => {
      if (!woke.has(owner)) return;
      record?.build();
      remake();
    });
  };
  return handle;
}
