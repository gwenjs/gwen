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
} from "../types/colliders";
import { usePhysics3D } from "../composables";
import { useEntityId } from "#gwen/actor";
import { useActorMesh3D } from "../plugin/actor-mesh";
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

/**
 * Attach a trimesh collider to the current entity.
 *
 * **3D only — not available in \@gwenjs/physics2d.**
 *
 * The mesh goes on the one body of the actor, in any order with the body composable, and it is
 * built after the factory. With no body composable, that body is static, at the actor's node.
 * Mesh colliders are recommended for static bodies only; using them on dynamic bodies incurs
 * significant performance overhead in the Rapier3D solver.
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
 *   Alone: vertex/index arrays (copied at the call) or a pre-baked BVH URL. Every form takes
 *   `sensor`, `group`, the offsets, `material`, `friction` and `restitution`: an explicit `friction` or
 *   `restitution` (`0` included) overrides that one field of the `material` preset.
 * @returns A {@link MeshColliderHandle3D}: the collider of the actor, whose `colliderId` is its
 *   index, with `status`, `ready`, `abort()` and `rebuild()`.
 * @throws {GwenError} `PHYSICS3D:INVALID_SHAPE` when a string reaches the runtime: the build did
 *   not rewrite the path (`vite.bvhPrebake` is off, or the call is not one the transform reads:
 *   the path is held in anything but a literal or a `const` string binding, the options are a variable or hold a spread or a computed key, or
 *   `mesh` is not a string literal or is repeated). Nothing is registered.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} When the build of the body refuses the mesh (`PHYSICS3D:INVALID_SHAPE` or
 *   `INVALID_MESH_BUFFER`): the spawn throws, no body stays and `ready` rejects with the error.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * // Synchronous — inline mesh data
 * const TerrainActor = defineActor(TerrainPrefab, () => {
 *   useMeshCollider({ vertices: terrainVerts, indices: terrainIndices })
 *   useStaticBody()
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
  // This guard comes first: it must throw before usePhysics3D() runs.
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
  // Outside an actor, this call throws. Below, the url comes last: the handle names the file.
  useEntityId("useMeshCollider");
  const options = isPreloadedBvhHandle(first) ? { ...second, __bvhUrl: first.url } : first;
  return useActorMesh3D(physics, options);
}
