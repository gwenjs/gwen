import type { Physics3DColliderOptions } from "../types/colliders";
import { _fetchBvhBuffer } from "./bvh-fetch";
import {
  getBvhWorker,
  BVH_WORKER_THRESHOLD,
  _bvhWorkerCallbacks,
  getNextBvhJobId,
  registerBvhCallback,
} from "./bvh";
import { resolveColliderMaterial } from "./physics3d-utils";
import { noteHeightfield, noteMesh } from "./debug-shapes";
import { bvhKey, type BvhLoad, type PluginContext } from "./plugin-context";
import { callPhysics3DExport } from "./wasm-errors";
import { GwenError } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "../errors/codes";
import { copyForTransfer } from "../internal/array-buffer";
import { liveWasmBridge } from "../internal/unchecked";

declare global {
  /** `gwen:features` sets it: `false` when no module of the game can add a mesh collider. */
  var __GWEN_PHYSICS3D_MESH_WORKER__: boolean | undefined;
}

/** The options of a collider of a built body. `oneWay`: box, sphere and capsule only. */
type LateColliderOptions = Physics3DColliderOptions & {
  readonly oneWay?: boolean | undefined;
  readonly axis?: "x" | "y" | "z" | undefined; // Capsule only.
};

/** Keeps a load under its slot and its id, with the body it started on. */
function trackLoad(
  ctx: PluginContext,
  slot: number,
  colliderId: number,
  load: Pick<BvhLoad, "ac" | "ready" | "reject">,
): BvhLoad {
  const key = bvhKey(slot, colliderId);
  const entry = { ...load, colliderId, body: ctx.bodyByEntity.get(slot), landed: false };
  // Deleted first: the order of the map is the order the loads started.
  ctx._pendingBvhLoads.delete(key);
  ctx._pendingBvhLoads.set(key, entry);
  return entry;
}

/** Throws when the body of a load is gone: its slot may serve another one. */
function requireBody(ctx: PluginContext, slot: number, load: BvhLoad): void {
  if (ctx.bodyByEntity.get(slot) === load.body) return;
  throw new GwenError(Physics3DErrorCodes.BODY_NOT_FOUND, "the body of the collider is gone.");
}

/**
 * Add one collider through Rust. Every shape export returns `true` or throws a typed error.
 * A bridge that lacks a shape export throws a `TypeError` that names it at the call.
 * A mesh with a BVH (baked url or worker) returns `true` at once.
 * A lacking `physics3d_load_bvh_collider` rejects its `ready` with that `TypeError`.
 */
export function addColliderWasm(
  ctx: PluginContext,
  slot: number,
  finalOptions: LateColliderOptions,
  colliderId: number,
  /** Runs when a mesh that loads is in the world. */
  landed: () => void,
): boolean | undefined {
  const idx = slot;
  const { friction, restitution, density } = resolveColliderMaterial(finalOptions);
  const isSensor = finalOptions.isSensor ?? false;
  const [membership, filter] = ctx.layerRegistry.bitsOf(finalOptions, ctx);
  const ox = finalOptions.offsetX ?? 0;
  const oy = finalOptions.offsetY ?? 0;
  const oz = finalOptions.offsetZ ?? 0;
  const shape = finalOptions.shape;
  // The last, optional arguments of the three primitive exports. Rust reads a density on a
  // sensor only.
  const oneWay: [] | [number] = finalOptions.oneWay ? [1] : [];
  const given = finalOptions.density;
  const tail: [] | [number] | [number, number] =
    given === undefined ? oneWay : [oneWay[0] ?? 0, given];

  if (shape.type === "box") {
    return callPhysics3DExport(ctx, "physics3d_add_box_collider", () =>
      liveWasmBridge(ctx.wasmBridge).physics3d_add_box_collider(
        idx,
        shape.halfX,
        shape.halfY,
        shape.halfZ,
        ox,
        oy,
        oz,
        isSensor,
        friction,
        restitution,
        membership,
        filter,
        colliderId,
        ...tail,
      ),
    );
  }
  if (shape.type === "sphere") {
    return callPhysics3DExport(ctx, "physics3d_add_sphere_collider", () =>
      liveWasmBridge(ctx.wasmBridge).physics3d_add_sphere_collider(
        idx,
        shape.radius,
        ox,
        oy,
        oz,
        isSensor,
        friction,
        restitution,
        membership,
        filter,
        colliderId,
        ...tail,
      ),
    );
  }
  if (shape.type === "capsule") {
    // The argument after `oneWay`. Left out for Y, with no density after it.
    const axis = finalOptions.axis === "x" ? 1 : finalOptions.axis === "z" ? 2 : 0;
    const last: [] | [number] | [number, number] | [number, number, number] =
      given !== undefined ? [oneWay[0] ?? 0, axis, given] : axis ? [oneWay[0] ?? 0, axis] : oneWay;
    return callPhysics3DExport(ctx, "physics3d_add_capsule_collider", () =>
      liveWasmBridge(ctx.wasmBridge).physics3d_add_capsule_collider(
        idx,
        shape.radius,
        shape.halfHeight,
        ox,
        oy,
        oz,
        isSensor,
        friction,
        restitution,
        membership,
        filter,
        colliderId,
        ...last,
      ),
    );
  }
  if (shape.type === "heightfield") {
    const added = callPhysics3DExport(ctx, "physics3d_add_heightfield_collider", () =>
      liveWasmBridge(ctx.wasmBridge).physics3d_add_heightfield_collider(
        idx,
        shape.heights,
        shape.rows,
        shape.cols,
        shape.scaleX ?? 1,
        shape.scaleY ?? 1,
        shape.scaleZ ?? 1,
        friction,
        restitution,
        membership,
        filter,
        colliderId,
      ),
    );
    if (__GWEN_DEV__) noteHeightfield(finalOptions, shape);
    return added;
  }
  if (shape.type === "mesh") {
    // ── Async path: pre-baked BVH URL ───────────────────────────────────
    if (finalOptions.__bvhUrl) {
      const bvhUrl = finalOptions.__bvhUrl;
      const ac = new AbortController();
      let resolveReady!: () => void;
      let rejectReady!: (e: unknown) => void;
      const ready = new Promise<void>((res, rej) => {
        resolveReady = res;
        rejectReady = rej;
      });

      const load = trackLoad(ctx, slot, colliderId, { ac, ready, reject: rejectReady });

      // A throw inside `then` reaches `catch`, which rejects `ready`.
      _fetchBvhBuffer(bvhUrl, ctx.serviceEngine)
        .then((ab) => {
          if (ac.signal.aborted) return;
          requireBody(ctx, slot, load);
          callPhysics3DExport(ctx, "physics3d_load_bvh_collider", () =>
            liveWasmBridge(ctx.wasmBridge).physics3d_load_bvh_collider(
              idx,
              new Uint8Array(ab),
              ox,
              oy,
              oz,
              isSensor,
              friction,
              restitution,
              membership,
              filter,
              colliderId,
            ),
          );
          load.landed = true;
          landed();
          // A baked file: its geometry is in no JS array.
          if (__GWEN_DEV__) noteMesh(finalOptions, new Float32Array(0), new Uint32Array(0));
          resolveReady();
        })
        .catch(rejectReady);

      return;
    }
    // ── Sync path: inline vertices + indices ─────────────────────────────
    // With the flag off, a big mesh is built at once, as a small one is. The flag is read here,
    // in the condition, so that the build drops the branch and the worker with it.
    const triCount = shape.indices.length / 3;
    if (
      (typeof __GWEN_PHYSICS3D_MESH_WORKER__ !== "undefined"
        ? __GWEN_PHYSICS3D_MESH_WORKER__
        : true) &&
      triCount >= BVH_WORKER_THRESHOLD &&
      typeof Worker !== "undefined"
    ) {
      const jobId = getNextBvhJobId();
      const ac = new AbortController();
      let resolveReady!: () => void;
      let rejectReady!: (e: unknown) => void;
      const ready = new Promise<void>((res, rej) => {
        resolveReady = res;
        rejectReady = rej;
      });

      const load = trackLoad(ctx, slot, colliderId, { ac, ready, reject: rejectReady });
      /** Dev: copies of what the worker gets. The posted buffers leave this thread. */
      let sent: [Float32Array, Uint32Array] | undefined;

      registerBvhCallback(
        jobId,
        (bvhBytes: Uint8Array) => {
          if (ac.signal.aborted) return;
          // The worker calls this from `onmessage`: a throw here would be lost and `ready`
          // would never settle. Reject `ready` with the typed error instead.
          try {
            requireBody(ctx, slot, load);
            callPhysics3DExport(ctx, "physics3d_load_bvh_collider", () =>
              liveWasmBridge(ctx.wasmBridge).physics3d_load_bvh_collider(
                idx,
                bvhBytes,
                ox,
                oy,
                oz,
                isSensor,
                friction,
                restitution,
                membership,
                filter,
                colliderId,
              ),
            );
            load.landed = true;
            landed();
            if (__GWEN_DEV__) {
              if (sent) noteMesh(finalOptions, ...sent);
            }
            resolveReady();
          } catch (err: unknown) {
            rejectReady(err);
          }
        },
        rejectReady,
      );

      try {
        const { vertices, indices } = shape;
        const vBuf = copyForTransfer(vertices.buffer, vertices.byteOffset, vertices.byteLength);
        const iBuf = copyForTransfer(indices.buffer, indices.byteOffset, indices.byteLength);
        if (__GWEN_DEV__) {
          sent = [new Float32Array(vBuf.slice(0)), new Uint32Array(iBuf.slice(0))];
        }
        getBvhWorker().postMessage(
          {
            id: jobId,
            vertices: new Float32Array(vBuf),
            indices: new Uint32Array(iBuf),
          },
          [vBuf, iBuf],
        );
      } catch (e) {
        _bvhWorkerCallbacks.delete(jobId);
        rejectReady(e);
      }

      return;
    }

    const added = callPhysics3DExport(ctx, "physics3d_add_mesh_collider", () =>
      liveWasmBridge(ctx.wasmBridge).physics3d_add_mesh_collider(
        idx,
        shape.vertices,
        shape.indices,
        ox,
        oy,
        oz,
        isSensor,
        friction,
        restitution,
        membership,
        filter,
        colliderId,
      ),
    );
    if (__GWEN_DEV__) noteMesh(finalOptions, shape.vertices, shape.indices);
    return added;
  }
  if (shape.type === "convex") {
    // The density of the preset or the default is not one a sensor was given.
    const preset: [] | [number] = given === undefined ? [1] : [];
    return callPhysics3DExport(ctx, "physics3d_add_convex_collider", () =>
      liveWasmBridge(ctx.wasmBridge).physics3d_add_convex_collider(
        idx,
        shape.vertices,
        ox,
        oy,
        oz,
        isSensor,
        friction,
        restitution,
        density,
        membership,
        filter,
        colliderId,
        ...preset,
      ),
    );
  }
  return true;
}
