/** The mesh of an actor record. Only a mesh with a source brings this file into a game. */
import { onDestroy, useEntityId } from "#gwen/actor";
import { useEngine } from "#gwen/core";
import type { PhysicsGroup } from "@gwenjs/physics-core";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "../errors/codes";
import type { Physics3DAPI } from "../types/api";
import type {
  MeshColliderHandle3D,
  MeshColliderOptions,
  Physics3DColliderOptions,
} from "../types/colliders";
import { bodyIdOf, useActorBody3D } from "./actor-body";
import { addColliderImpl } from "./collider-management";
import { entitySlot } from "./entity-owner";
import { bvhKey, type PluginContext } from "./plugin-context";
import { hasPhysics3DCode } from "./wasm-errors";

/** A mesh being built from a baked url or in the BVH worker. */
export type MeshLoad = { readonly ready: Promise<void>; abort(): void };

/** Who adds a mesh to the record of an actor. Read at each add. */
export interface MeshSource {
  /** The baked file the add loads, in place of the arrays of the shape. */
  readonly url?: string | undefined;
  /** After each add. No `load`: the mesh is in the world already. */
  added(load?: MeshLoad): void;
  /** The add threw `error`: the collider is not there. */
  refused(error: unknown): void;
}

/** The value of `Collider3D.mesh`: it adds the collider in place of the encoder. */
export type MeshHook = (
  ctx: PluginContext,
  entityId: EntityId,
  options: Physics3DColliderOptions & { readonly colliderId: number },
) => void;

/** Tells `source` what each add of its mesh did: a build of the body, or a late add. */
export function meshHook(source: MeshSource): MeshHook {
  return (ctx, entityId, options) => {
    const key = bvhKey(entitySlot(entityId), options.colliderId);
    const before = ctx._pendingBvhLoads.get(key);
    const { url } = source;
    try {
      addColliderImpl(ctx, entityId, url === undefined ? options : { ...options, __bvhUrl: url });
    } catch (err: unknown) {
      source.refused(err);
      throw err;
    }
    const load = ctx._pendingBvhLoads.get(key);
    // The entry of before: this add made no load.
    if (load === undefined || load === before) return source.added();
    source.added({ ready: load.ready, abort: () => load.ac.abort() });
  };
}

/**
 * Adds a mesh to the body of the actor being built, in the world of `physics`. Factory only.
 * With no body composable, that body is static, at the actor's node. The mesh is built after the
 * factory, from a baked url (`__bvhUrl`) or from copies of `vertices` and `indices`.
 *
 * `ready` rejects with `PHYSICS3D:BVH_LOAD_FAILED` on a failed load (`enable()` loads again),
 * with the code of a refused mesh, with `PHYSICS3D:BODY_NOT_FOUND` when the actor ends first, and
 * with `PHYSICS3D:NOT_INITIALIZED` when the engine ends during a load. A material set during the
 * load that the world refuses (`PHYSICS3D:INVALID_COLLIDER`) rejects it too: the mesh is there,
 * with the material of its add. It stays pending after `remove()` or `abort()`, and when the
 * engine ends while the body is off: disabled, not released or asleep. A rejection that nothing
 * reads is not an unhandled one.
 *
 * `rebuild()` does nothing after `remove()` or `abort()`. With no body in the world (in the
 * factory, or while it is off) the arrays are not checked: the next build throws the code of a
 * refused mesh. In the world, a refused rebuild rejects with `PHYSICS3D:MESH_REBUILD_FAILED` and
 * keeps the old geometry. During a load, an accepted one replaces the load and resolves `ready`,
 * and a refused one leaves it running. It rejects with `PHYSICS3D:STALE_ENTITY` once the actor
 * is gone.
 */
export function useActorMesh3D(
  physics: Physics3DAPI,
  options: MeshColliderOptions,
): MeshColliderHandle3D {
  const entityId = useEntityId("useMeshCollider");
  const { __bvhUrl, vertices, indices, sensor: isSensor = false, ...surface } = options;
  // Copies: the mesh is built after the factory, and again at each build.
  const shape = {
    type: "mesh" as const,
    vertices: new Float32Array(vertices ?? []),
    indices: new Uint32Array(indices ?? []),
  };
  let url = __bvhUrl;

  let status: MeshColliderHandle3D["status"] = "loading";
  let resolveReady: () => void = () => undefined;
  let rejectReady: (error: unknown) => void = () => undefined;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  ready.catch(() => undefined);
  const settle = (next: "active" | "error", error?: unknown): void => {
    status = next;
    if (next === "active") resolveReady();
    else rejectReady(error);
  };

  /** The load in flight. A replaced one is no longer heard. */
  let load: MeshLoad | undefined;
  /** The options and the body of the last add. */
  let added: Physics3DColliderOptions | undefined;
  let bodyId: number | undefined;
  /** The last `setGroup`: `added` still has the filter of its add. */
  let regrouped: PhysicsGroup | undefined;
  /** `remove()` or `abort()` ran: nothing adds the mesh again. */
  let closed = false;
  let gone = false;

  /** The body of the last add is still the one of the actor. */
  const inWorld = (): boolean => bodyId !== undefined && bodyIdOf(physics, entityId) === bodyId;

  /**
   * A load or a rebuild put the mesh in the world, enabled: the record writes its `enabled`, its
   * group and its material. On the body of a released actor too, where they hold from the next life. A
   * material set during the load is refused only now, and ends `ready` with its code.
   */
  const land = (): void => {
    const { enabled } = base;
    base.enabled = enabled;
    if (regrouped) base.setGroup(regrouped);
    try {
      base.setMaterial({});
    } catch (error: unknown) {
      return settle("error", error);
    }
    settle("active");
  };

  // First: refused in a state, before any listener.
  const record = useActorBody3D(physics, "useMeshCollider");

  // Read before the plugins go: a body that is off then has no mesh to miss. The teardown ends the
  // actor first, and reads it then: the hook is for an actor it drops with no callback.
  let heldAtStop = false;
  const engine = useEngine("useMeshCollider");
  const unhookStop = engine.hooks.hook("engine:stop", () => {
    heldAtStop = inWorld();
  });
  // Before the add, which can throw: a factory that throws runs the hooks registered until then.
  onDestroy(unhookStop);

  const hook = meshHook({
    get url() {
      return url;
    },
    added(next) {
      bodyId = bodyIdOf(physics, entityId);
      load = next;
      if (next === undefined) return settle("active");
      status = "loading";
      next.ready.then(
        () => {
          if (load !== next) return;
          load = undefined;
          land();
        },
        (error: unknown) => {
          if (load !== next) return;
          // A body that left the world ended its load. The end of the engine takes every body.
          const ended = hasPhysics3DCode(error, Physics3DErrorCodes.NOT_INITIALIZED);
          if (!(ended ? heldAtStop : inWorld())) return;
          load = undefined;
          settle("error", error);
        },
      );
    },
    refused: (error) => settle("error", error),
  });
  const mesh: MeshHook = (ctx, id, colliderOptions) => {
    hook(ctx, id, colliderOptions);
    added = colliderOptions;
  };
  const base = record.add({ ...surface, shape, isSensor, mesh });

  onDestroy(() => {
    gone = true;
    // The teardown ended the actor, not the game: its load stays, for the plugin teardown to fail.
    if (engine.state === "stopping" || engine.state === "faulted") {
      heldAtStop = inWorld();
      return;
    }
    load = undefined;
    if (closed) return;
    // A settled `ready` keeps its answer.
    rejectReady(
      new GwenError(Physics3DErrorCodes.BODY_NOT_FOUND, "the actor ended before its mesh."),
    );
  });

  const remove = (): void => {
    closed = true;
    // First the collider: its removal knows the load. Then a load of a body that is off.
    base.remove();
    load?.abort();
    load = undefined;
  };

  /** One synchronous rebuild, which blocks for the length of the build. */
  const rebuildInWorld = (nextVertices: Float32Array, nextIndices: Uint32Array): void => {
    let cause: unknown;
    try {
      // The rebuild takes no option from the collider it replaces: hand it all of them.
      const id = base.colliderId;
      if (physics.rebuildMeshCollider(entityId, id, nextVertices, nextIndices, added)) return;
    } catch (err: unknown) {
      cause = err;
    }
    // A load still in flight goes on: its mesh is the old geometry.
    if (load === undefined) status = "error";
    // Another error (a dead entity) passes through as it is.
    const refused = cause instanceof GwenError && "exportName" in cause;
    if (cause !== undefined && !refused) throw cause;
    const message =
      cause === undefined
        ? `Mesh collider rebuild failed for entity ${String(entityId)}, collider ${base.colliderId}.`
        : "Mesh collider rebuild failed.";
    throw new GwenError(Physics3DErrorCodes.MESH_REBUILD_FAILED, message, {
      composable: "useMeshCollider",
      cause,
    });
  };

  return {
    colliderId: base.colliderId,
    isSensor,
    get enabled() {
      return base.enabled;
    },
    set enabled(enabled) {
      base.enabled = enabled;
    },
    setMaterial: (material) => base.setMaterial(material),
    setGroup(group) {
      base.setGroup(group);
      regrouped = group;
    },
    remove,
    get touching() {
      return base.touching;
    },
    onEnter: base.onEnter,
    onExit: base.onExit,
    get status() {
      return status;
    },
    ready,
    abort() {
      if (status !== "loading") return;
      remove();
      status = "error";
    },
    async rebuild(nextVertices, nextIndices) {
      if (closed) return;
      const next = {
        vertices: new Float32Array(nextVertices),
        indices: new Uint32Array(nextIndices),
      };
      // With no body in the world, only the geometry of the next build changes. A dead actor, or
      // a body the service removed, gets the answer of the service.
      const live = gone || inWorld() || (added !== undefined && record.active);
      if (live) rebuildInWorld(next.vertices, next.indices);
      shape.vertices = next.vertices;
      shape.indices = next.indices;
      url = undefined;
      if (!live) return;
      // The load of the replaced arrays, if one runs: its result adds nothing.
      load?.abort();
      load = undefined;
      land();
    },
  };
}
