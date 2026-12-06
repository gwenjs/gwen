/**
 * @file useMeshCollider() — attaches a trimesh collider to the current entity.
 *
 * **3D only — not available in \@gwenjs/physics2d.**
 *
 * A mesh collider uses a triangle mesh for precise concave collision geometry.
 * It is more expensive than convex or primitive shapes, so prefer convex or
 * primitive shapes for dynamic bodies. Mesh colliders are best suited for
 * static terrain and environment geometry.
 *
 * When called with a pre-baked BVH URL (via the `gwen:physics3d` Vite plugin or
 * `preloadMeshCollider`), or with a mesh large enough to be built in the BVH worker, the load
 * is performed asynchronously. The returned handle exposes `status`, `ready`, and `abort()` to
 * track and control the load.
 */
import type {
  BakedMeshColliderOptions,
  GlbMeshColliderOptions,
  GlbPath,
  MeshColliderHandle3D,
  MeshColliderOptions,
  Physics3DColliderOptions,
} from "../types";
import { usePhysics3D } from "../composables";
import { _getActorEntityId } from "@gwenjs/core/internal";
import { nextColliderId } from "./collider-id";
import type { PreloadedBvhHandle } from "../index";
import { GwenError } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "../errors/codes";

/**
 * Type guard for {@link PreloadedBvhHandle}.
 *
 * @param v - Value to test.
 * @returns `true` when `v` is a `PreloadedBvhHandle`.
 */
function isPreloadedBvhHandle(v: unknown): v is PreloadedBvhHandle {
  return typeof v === "object" && v !== null && "url" in v && "status" in v;
}

/** True when `err` is the typed error one WASM export threw (`GwenWasmError.exportName`). */
function isRejectionOf(err: unknown, exportName: string): err is GwenError {
  if (!(err instanceof GwenError)) return false;
  const name: unknown = Reflect.get(err, "exportName");
  return name === exportName;
}

/**
 * Attach a trimesh collider to the current entity.
 *
 * **3D only — not available in \@gwenjs/physics2d.**
 *
 * Must be called after {@link useStaticBody} or {@link useDynamicBody} has
 * registered the body for this entity. Mesh colliders are recommended for
 * static bodies only; using them on dynamic bodies incurs significant performance
 * overhead in the Rapier3D solver.
 *
 * Three forms. `useMeshCollider(path, options?)` takes a relative `.glb` path that the
 * `gwen:physics3d` Vite plugin rewrites at build time when `vite.bvhPrebake` is `true`.
 * `useMeshCollider(handle, options?)` takes the handle `preloadMeshCollider(url)` returned.
 * `useMeshCollider(options)` takes the geometry or a baked url.
 *
 * @param path - A string literal, or a `const` binding of one, that starts with `./` or `../` and
 *   ends with `.glb` ({@link GlbPath}). It is replaced at build time: it must not reach the runtime.
 * @param handle - A {@link PreloadedBvhHandle} returned by `preloadMeshCollider(url)`. Its url
 *   is the baked file the collider loads.
 * @param options - With a `path`: {@link GlbMeshColliderOptions} (`mesh` names the mesh to bake),
 *   written as an object literal in the call, `mesh` as a string literal. A variable that holds the options is not baked.
 *   With a `handle`: {@link BakedMeshColliderOptions}, kept by `rebuild()`.
 *   Alone: vertex/index arrays or a pre-baked BVH URL. Every form takes `isSensor`, `layer`,
 *   `mask`, the offsets, `material`, `friction` and `restitution`: an explicit `friction` or
 *   `restitution` (`0` included) overrides that one field of the `material` preset.
 * @returns A {@link MeshColliderHandle3D} with `colliderId`, `remove()`,
 *   `status`, `ready`, and `abort()`.
 * @throws {GwenError} `PHYSICS3D:INVALID_SHAPE` when a string reaches the runtime: the build did
 *   not rewrite the path (`vite.bvhPrebake` is off, or the call is not one the transform reads:
 *   the path is held in anything but a literal or a `const` string binding, the options are a variable or hold a spread or a computed key, or
 *   `mesh` is not a string literal or is repeated). Nothing is registered.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 *
 * @example
 * ```typescript
 * // Synchronous — inline mesh data
 * const TerrainActor = defineActor(TerrainPrefab, () => {
 *   useStaticBody()
 *   useMeshCollider({ vertices: terrainVerts, indices: terrainIndices })
 * })
 *
 * // Async — pre-baked BVH (needs `vite.bvhPrebake: true`: the Vite plugin rewrites the literal path)
 * const TerrainActor = defineActor(TerrainPrefab, () => {
 *   useStaticBody()
 *   const { ready } = useMeshCollider('./terrain.glb')
 *   // A failed load rejects with PHYSICS3D:BVH_LOAD_FAILED
 *   ready.then(() => console.log('terrain collider active'), (err) => console.error(err))
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useMeshCollider(
  path: GlbPath,
  options?: GlbMeshColliderOptions,
): MeshColliderHandle3D;
export function useMeshCollider(
  handle: PreloadedBvhHandle,
  options?: BakedMeshColliderOptions,
): MeshColliderHandle3D;
export function useMeshCollider(options: MeshColliderOptions): MeshColliderHandle3D;
export function useMeshCollider(
  first: GlbPath | PreloadedBvhHandle | MeshColliderOptions,
  second?: GlbMeshColliderOptions | BakedMeshColliderOptions,
): MeshColliderHandle3D {
  // A string only reaches this line when the build did not rewrite the call: the plugin is off,
  // or the call is one the transform does not read (readCandidate in packages/vite/src/transforms/
  // bvh-prebake.ts): a path that is neither a literal nor a `const` string binding, options that are not an inline object literal (a variable,
  // a spread, a computed key), or a `mesh` that is not a string literal or is repeated.
  // This guard comes first: it must throw before usePhysics3D() and nextColliderId() run.
  if (typeof first === "string") {
    throw new GwenError(
      Physics3DErrorCodes.INVALID_SHAPE,
      `A path reached useMeshCollider at run time: "${first}". Only the build turns a relative .glb path into a baked collider.`,
      {
        composable: "useMeshCollider",
        hint: __GWEN_DEV__
          ? "Set vite.bvhPrebake to true in the physics3d module options and pass a string literal path, or pass { vertices, indices }."
          : undefined,
      },
    );
  }
  const physics = usePhysics3D();
  const entityId = _getActorEntityId("useMeshCollider");
  const colliderId = nextColliderId();

  // Normalise: PreloadedBvhHandle + its options → MeshColliderOptions. The url comes last: the
  // handle names the baked file.
  const opts: MeshColliderOptions = isPreloadedBvhHandle(first)
    ? { ...second, __bvhUrl: first.url }
    : first;

  // Tracks the current collider options. rebuild() hands friction, restitution, material, the
  // offsets, isSensor, layer and mask of these options back to the plugin; the geometry is its own.
  let currentOptions: MeshColliderOptions = opts;

  // ── Status / ready / abort tracking ──────────────────────────────────────────

  let _status: MeshColliderHandle3D["status"] = "active";

  // With no load in flight, ready is already resolved
  let _ready: Promise<void> = Promise.resolve();
  let _abortFn: () => void = () => {
    // no-op for synchronous colliders
  };

  const collider: Physics3DColliderOptions = {
    shape: {
      type: "mesh",
      // Provide empty buffers as placeholders when using the async BVH path
      vertices: opts.vertices ?? new Float32Array(0),
      indices: opts.indices ?? new Uint32Array(0),
    },
    colliderId,
    ...(opts.isSensor !== undefined ? { isSensor: opts.isSensor } : {}),
    ...(opts.layer !== undefined ? { layer: opts.layer } : {}),
    ...(opts.mask !== undefined ? { mask: opts.mask } : {}),
    ...(opts.offsetX !== undefined ? { offsetX: opts.offsetX } : {}),
    ...(opts.offsetY !== undefined ? { offsetY: opts.offsetY } : {}),
    ...(opts.offsetZ !== undefined ? { offsetZ: opts.offsetZ } : {}),
    ...(opts.friction !== undefined ? { friction: opts.friction } : {}),
    ...(opts.restitution !== undefined ? { restitution: opts.restitution } : {}),
    ...(opts.material !== undefined ? { material: opts.material } : {}),
    ...(opts.__bvhUrl !== undefined ? { __bvhUrl: opts.__bvhUrl } : {}),
  };
  physics.addCollider(entityId, collider);

  // A baked BVH url and a mesh built in the worker both leave a load in flight.
  const pending = physics._getBvhLoadState(colliderId);
  // Set by rebuild(): the replaced load may still settle later and must not touch `status`.
  let superseded = false;
  if (pending) {
    _status = "loading";
    _ready = pending.ready.then(
      () => {
        if (!superseded) _status = "active";
      },
      (err: unknown) => {
        if (!superseded) _status = "error";
        throw err;
      },
    );
    // A caller that never reads `ready` must not crash on an unhandled rejection.
    _ready.catch(() => undefined);
    _abortFn = () => {
      // A load that already ended leaves the collider as it is.
      if (_status !== "loading") return;
      pending.abort();
      _status = "error";
    };
  }

  return {
    get colliderId() {
      return colliderId;
    },
    get status() {
      return _status;
    },
    get ready() {
      return _ready;
    },
    abort() {
      _abortFn();
    },
    async rebuild(vertices: Float32Array, indices: Uint32Array): Promise<void> {
      // RFC-06c (not implemented): build the BVH in a Worker, then call rebuildMeshCollider
      // with the result.
      //
      // Current implementation: one synchronous rebuildMeshCollider call below. It blocks the
      // main thread for the length of the build, and nothing is awaited.
      currentOptions = { ...currentOptions, vertices, indices };
      // A load still in flight would land on this id after the rebuild: cancel it first.
      if (pending) {
        pending.abort();
        superseded = true;
      }
      _status = "loading";
      const rebuildOpts: Pick<
        Physics3DColliderOptions,
        | "isSensor"
        | "friction"
        | "restitution"
        | "material"
        | "layer"
        | "mask"
        | "offsetX"
        | "offsetY"
        | "offsetZ"
      > = {};
      if (currentOptions.isSensor !== undefined) rebuildOpts.isSensor = currentOptions.isSensor;
      if (currentOptions.layer !== undefined) rebuildOpts.layer = currentOptions.layer;
      if (currentOptions.mask !== undefined) rebuildOpts.mask = currentOptions.mask;
      if (currentOptions.friction !== undefined) rebuildOpts.friction = currentOptions.friction;
      if (currentOptions.restitution !== undefined) {
        rebuildOpts.restitution = currentOptions.restitution;
      }
      if (currentOptions.material !== undefined) rebuildOpts.material = currentOptions.material;
      if (currentOptions.offsetX !== undefined) rebuildOpts.offsetX = currentOptions.offsetX;
      if (currentOptions.offsetY !== undefined) rebuildOpts.offsetY = currentOptions.offsetY;
      if (currentOptions.offsetZ !== undefined) rebuildOpts.offsetZ = currentOptions.offsetZ;
      let ok: boolean;
      try {
        ok = physics.rebuildMeshCollider(entityId, colliderId, vertices, indices, rebuildOpts);
      } catch (err: unknown) {
        _status = "error";
        // The export now throws a typed error where it used to answer `false`. Report the same
        // MESH_REBUILD_FAILED and keep the typed error as `cause`. Other errors (a dead entity)
        // pass through unchanged.
        if (isRejectionOf(err, "physics3d_rebuild_mesh_collider")) {
          throw new GwenError(
            Physics3DErrorCodes.MESH_REBUILD_FAILED,
            "Mesh collider rebuild failed.",
            { composable: "useMeshCollider", cause: err },
          );
        }
        throw err;
      }
      if (!ok) {
        _status = "error";
        throw new GwenError(
          Physics3DErrorCodes.MESH_REBUILD_FAILED,
          `Mesh collider rebuild failed for entity ${String(entityId)}, collider ${colliderId}.`,
          { composable: "useMeshCollider" },
        );
      }
      _status = "active";
    },
    remove() {
      physics.removeCollider(entityId, colliderId);
    },
  };
}
