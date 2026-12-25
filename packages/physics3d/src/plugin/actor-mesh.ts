/** The mesh of an actor record. Only a mesh with a source brings this file into a game. */
import type { EntityId } from "@gwenjs/schema";
import type { Physics3DColliderOptions } from "../types/colliders";
import { addColliderImpl } from "./collider-management";
import { entitySlot } from "./entity-owner";
import { bvhKey, type PluginContext } from "./plugin-context";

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
