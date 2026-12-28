import type {
  BodyCollider,
  MaterialValues,
  PhysicsGroup,
  SharedMaterialPreset,
} from "@gwenjs/physics-core";

// ─── Colliders ─────────────────────────────────────────────────────────────────

/**
 * Discriminated union of supported 3D collider shapes.
 */
export type Physics3DColliderShape =
  | { type: "box"; halfX: number; halfY: number; halfZ: number }
  | { type: "sphere"; radius: number }
  | { type: "capsule"; radius: number; halfHeight: number }
  | { type: "mesh"; vertices: Float32Array; indices: Uint32Array }
  | { type: "convex"; vertices: Float32Array }
  | {
      type: "heightfield";
      /** Row-major flat array of rows × cols height values. */
      heights: Float32Array;
      /** Number of rows (Z axis). */
      rows: number;
      /** Number of columns (X axis). */
      cols: number;
      /** World-space width of the entire heightfield in metres. @default 1 */
      scaleX?: number;
      /** World-space maximum height multiplier in metres. @default 1 */
      scaleY?: number;
      /** World-space depth of the entire heightfield in metres. @default 1 */
      scaleZ?: number;
    };

/**
 * Built-in material presets for common surface types.
 *
 * - `'default'` — Standard values.
 * - `'ice'`     — Very low friction.
 * - `'rubber'`  — High friction and moderate restitution.
 * - `'metal'`   — Low friction, high density.
 */
export type Physics3DMaterialPreset = SharedMaterialPreset | "metal";

/** Numeric material values for a Physics3DMaterialPreset. */
export interface Physics3DMaterialValues {
  friction: number;
  restitution: number;
  density: number;
}

/** Lookup table for built-in material presets. A missing shared name is a compile error. */
export const PHYSICS3D_MATERIAL_PRESETS = {
  default: { friction: 0.5, restitution: 0.0, density: 1.0 },
  ice: { friction: 0.02, restitution: 0.0, density: 0.9 },
  rubber: { friction: 1.2, restitution: 0.6, density: 1.2 },
  metal: { friction: 0.3, restitution: 0.05, density: 7.8 },
} satisfies Record<SharedMaterialPreset, MaterialValues> &
  Record<Physics3DMaterialPreset, Physics3DMaterialValues>;

/**
 * Options for a single collider attached to a body.
 */
export interface Physics3DColliderOptions {
  /** Collider shape definition. */
  shape: Physics3DColliderShape;
  /** Local X offset from the body centre in metres. @default 0 */
  offsetX?: number | undefined;
  /** Local Y offset from the body centre in metres. @default 0 */
  offsetY?: number | undefined;
  /** Local Z offset from the body centre in metres. @default 0 */
  offsetZ?: number | undefined;
  /**
   * When true, generates collision events but produces no physical response.
   * A sensor of an actor changes nothing to how its body moves: no weight, no centre, no turn.
   * Only sensors count: a body with no other shape keeps their weight. A sensor from the service
   * does the same, unless it has a `density`.
   * @default false
   */
  isSensor?: boolean | undefined;
  /**
   * Friction coefficient ≥ 0.
   * @default 0.5
   */
  friction?: number | undefined;
  /**
   * Bounciness in [0, 1].
   * @default 0.0
   */
  restitution?: number | undefined;
  /**
   * Collider density in kg/m³, on a body of the service. A box, sphere or capsule reads it on a
   * sensor only: left out or `0`, the sensor weighs nothing beside a shape that weighs, and a
   * solid has 1. A convex reads it on a solid too, and takes that of `material` when left out.
   * Mesh and heightfield colliders ignore it.
   * @default 1.0
   */
  density?: number;
  /** A group of `defineCollisions`. */
  group?: PhysicsGroup | undefined;
  /**
   * Stable numeric collider id propagated to collision events and sensor state.
   * Defaults to the collider's array index when omitted.
   */
  colliderId?: number;
  /**
   * Material preset name. Built-in names are `default`, `ice`, `rubber`, and `metal`.
   * An unknown name throws `PHYSICS3D:UNKNOWN_MATERIAL`. Resolved on the WASM backend only.
   * Preset values fill friction and restitution when those fields are omitted. An explicit
   * number, `0` included, overrides that one field. The preset density reaches a convex
   * collider only, and is not a `density` given to a sensor.
   */
  material?: string;
  /**
   * URL to a pre-baked BVH binary asset emitted at Vite build time.
   * When set on a `mesh`-type collider, the plugin uses an async fetch pipeline
   * instead of the synchronous `physics3d_add_mesh_collider` path.
   *
   * Set automatically by the `gwen:physics3d` Vite plugin — do not write manually.
   * @internal
   */
  __bvhUrl?: string;
}

/** Handle returned by {@link useBoxCollider}. */
export type BoxColliderHandle = BodyCollider;
/** Handle returned by {@link useSphereCollider}. */
export type SphereColliderHandle = BodyCollider;
/** Handle returned by {@link useCapsuleCollider}. */
export type CapsuleColliderHandle = BodyCollider;

/**
 * Handle returned by {@link useMeshCollider}.
 *
 * The {@link BodyCollider} of the mesh, built after the factory, with the state of its build.
 */
export interface MeshColliderHandle3D extends BodyCollider {
  /**
   * `'loading'` until the mesh is in the world, and again while a later build loads it, then
   * `'active'`. `'error'` after a refused mesh, material or rebuild, a failed load or `abort()`.
   */
  readonly status: "loading" | "active" | "error";
  /**
   * Settles once: it resolves when the mesh is first in the world.
   * It rejects with `PHYSICS3D:BVH_LOAD_FAILED` on a failed load (`enable()` loads again), with
   * the code of a refused mesh, with `PHYSICS3D:BODY_NOT_FOUND` when the actor ends first, with
   * `PHYSICS3D:NOT_INITIALIZED` when the engine ends during a load, and with a `TypeError` that
   * names `physics3d_load_bvh_collider` when the bridge lacks it. A material set during the load
   * and refused (`PHYSICS3D:INVALID_COLLIDER`) rejects it too: the mesh keeps that of its add.
   * It stays pending after `remove()` or `abort()`, and when the engine ends while the body is
   * off (disabled, not released or asleep). Unread, a rejection is not an unhandled one.
   */
  readonly ready: Promise<void>;
  /** Removes a mesh that loads: `status` is `'error'`. A mesh in the world stays. */
  abort(): void;
  /**
   * Swap the collider geometry with new vertex and index data.
   *
   * The collider keeps its options (`friction`, `restitution`, `material`, the offsets,
   * `sensor`, `group`) and `enabled`. The arrays are copied, and later builds use them.
   * With no body in the world (in the factory, or while off) they are not checked: the next
   * build throws the code of a refused mesh. No-op after `remove()` or `abort()`.
   *
   * Under the hood this makes one synchronous call to `physics3d_rebuild_mesh_collider` on
   * the WASM bridge. It removes the old collider and inserts the new trimesh in the Rapier3D
   * world. The call blocks the main thread for the length of the build. The returned promise is
   * already settled when `rebuild()` returns. During a load, an accepted rebuild replaces the
   * load and resolves `ready`, and a refused one leaves it running.
   *
   * RFC-06c (build the BVH in a Web Worker) is not implemented. Nothing is sent to a Worker.
   *
   * @param vertices - New vertex positions `[x0,y0,z0, x1,y1,z1, ...]`.
   * @param indices  - New triangle indices `[a0,b0,c0, ...]`.
   * @returns A promise that resolves once the WASM swap is complete.
   * @throws {GwenError} `PHYSICS3D:MESH_REBUILD_FAILED` when `physics3d_rebuild_mesh_collider`
   *   rejects the rebuild (the typed WASM error is the `cause`) or when the entity has no body.
   *   The old geometry stays. With no load in flight, `status` is `'error'`.
   * @throws {GwenError} `PHYSICS3D:STALE_ENTITY` once the actor is gone.
   * @throws {TypeError} Naming `physics3d_rebuild_mesh_collider` when the bridge lacks it.
   */
  rebuild(vertices: Float32Array, indices: Uint32Array): Promise<void>;
}

/**
 * Options for {@link useMeshCollider}.
 *
 * Either provide `vertices` + `indices` for synchronous construction, or pass a relative
 * `.glb` path as the first argument (see {@link GlbPath}) and let the `gwen:physics3d` Vite
 * plugin populate `__bvhUrl` at build time. A handle from `preloadMeshCollider` takes
 * {@link BakedMeshColliderOptions} as its second argument instead.
 */
export interface MeshColliderOptions {
  /**
   * Flat vertex position array `[x0,y0,z0, x1,y1,z1, ...]`.
   * Required unless `__bvhUrl` is set (pre-baked async path).
   */
  vertices?: Float32Array;
  /**
   * Flat triangle index array `[i0,i1,i2, ...]`.
   * Required unless `__bvhUrl` is set (pre-baked async path).
   */
  indices?: Uint32Array;
  /**
   * URL to a pre-baked BVH binary asset emitted at Vite build time.
   * Set automatically by the `gwen:physics3d` Vite plugin — do not write manually.
   * @internal
   */
  __bvhUrl?: string;
  /** Events only, holds nothing. @default false */
  sensor?: boolean;
  /** Renamed to `sensor`. The service call keeps `isSensor`. */
  isSensor?: never;
  /** A group of `defineCollisions`. */
  group?: PhysicsGroup;
  /** Local-space X offset from the body origin. @default 0 */
  offsetX?: number;
  /** Local-space Y offset from the body origin. @default 0 */
  offsetY?: number;
  /** Local-space Z offset from the body origin. @default 0 */
  offsetZ?: number;
  /**
   * Friction coefficient ≥ 0.
   * @default 0.5
   */
  friction?: number;
  /**
   * Bounciness in [0, 1].
   * @default 0.0
   */
  restitution?: number;
  /**
   * Material preset name. Built-in names are `default`, `ice`, `rubber`, and `metal`.
   * An unknown name throws `PHYSICS3D:UNKNOWN_MATERIAL`. Resolved on the WASM backend only.
   * Preset values fill friction and restitution when those fields are omitted. An explicit
   * number, `0` included, overrides that one field. The preset density is not applied to a mesh.
   */
  material?: string;
}

/**
 * Options of a baked mesh: the handle form `useMeshCollider(handle, options)` of
 * {@link useMeshCollider}, and the base of {@link GlbMeshColliderOptions}.
 *
 * The geometry is in the baked file and the url comes from the handle or the build, so
 * `vertices`, `indices` and `__bvhUrl` are not options here.
 */
export type BakedMeshColliderOptions = Omit<
  MeshColliderOptions,
  "vertices" | "indices" | "__bvhUrl"
>;

/**
 * A relative `.glb` path the `gwen:physics3d` Vite plugin can bake at build time:
 * a string literal that starts with `./` or `../` and ends with `.glb`.
 * A `const` binding of such a literal has the same type and the build follows it when the name is
 * visible at the call (the same or an enclosing scope of the same module). A name also declared
 * with `var`, `enum` or `namespace` in the module is not followed. The options differ: the build
 * rewrites only an inline object literal.
 */
export type GlbPath = `./${string}.glb` | `../${string}.glb`;

/**
 * Options of the `.glb` form of {@link useMeshCollider}, `useMeshCollider(path, options)`.
 *
 * The build bakes the file, so the geometry and the baked url are not options here. `mesh`
 * names the mesh to bake and is read at build time. Write the options as an object literal in
 * the call, with no spread and no computed key, and `mesh` as a string literal written once. A
 * variable such as `const opts: GlbMeshColliderOptions = { friction: 1 }` type-checks but is not
 * baked, so the call throws `PHYSICS3D:INVALID_SHAPE` at run time.
 */
export type GlbMeshColliderOptions = BakedMeshColliderOptions & {
  /**
   * Name of the mesh to bake: the mesh of that name, or a mesh whose name ends in `_col`,
   * `_collision` or `_phys`. The first of these meshes in file order that holds a triangle
   * primitive wins. Omit it to bake the first triangle mesh of the file. It must be a string
   * literal written once in an inline object: the build reads it from the source.
   */
  mesh?: string;
};

/** Handle returned by {@link useConvexCollider}. */
export type ConvexColliderHandle3D = BodyCollider;

// ─── Compound collider ────────────────────────────────────────────────────────

/**
 * Specification for a single primitive shape within a compound collider.
 *
 * All offsets are in local body space (metres). `isSensor`, `friction`, and
 * `restitution` default to `false`, `0.5`, and `0.0` respectively when omitted. `density`, in
 * kg/m³, is read on a sensor only: left out or `0`, it weighs nothing beside a shape that weighs.
 */
export type CompoundShapeSpec =
  | {
      type: "box";
      /** Half-extent along the local X axis (metres). */
      halfX: number;
      /** Half-extent along the local Y axis (metres). */
      halfY: number;
      /** Half-extent along the local Z axis (metres). */
      halfZ: number;
      offsetX?: number;
      offsetY?: number;
      offsetZ?: number;
      isSensor?: boolean;
      friction?: number;
      restitution?: number;
      density?: number;
    }
  | {
      type: "sphere";
      radius: number;
      offsetX?: number;
      offsetY?: number;
      offsetZ?: number;
      isSensor?: boolean;
      friction?: number;
      restitution?: number;
      density?: number;
    }
  | {
      type: "capsule";
      radius: number;
      halfHeight: number;
      offsetX?: number;
      offsetY?: number;
      offsetZ?: number;
      isSensor?: boolean;
      friction?: number;
      restitution?: number;
      density?: number;
    };

/**
 * Options of `addCompoundCollider` of the service. `group` is shared across
 * all shapes in the compound body.
 */
export interface CompoundColliderOptions3D {
  /** Ordered list of primitive shapes to attach to the body. */
  shapes: CompoundShapeSpec[];
  /** A group of `defineCollisions`, one for all shapes. */
  group?: PhysicsGroup;
}

type WithSensor<S> = S extends unknown
  ? Omit<S, "isSensor" | "density"> & {
      /**
       * In kg/m³, 0 or more. On an actor, a `density` above 0 only says that the zone counts, for
       * the centre and the turn: each shape counts the same per volume. The weight stays the
       * `mass` of the body, 1 kg with none, so `0.1` and `5` give the same. A zone at 0 changes
       * nothing. The number is in kg/m³ only for the colliders of the service. A solid ignores
       * it, with the dev warning `PHYSICS3D:DENSITY_IGNORED`.
       */
      density?: number;
      /** Events only, holds nothing. @default false */
      sensor?: boolean;
      /** Renamed to `sensor`. The service call keeps `isSensor`. */
      isSensor?: never;
    }
  : never;

/** A shape of {@link useCompoundCollider}: a {@link CompoundShapeSpec} with `sensor`. */
export type UseCompoundShape3D = WithSensor<CompoundShapeSpec>;

/** Options for {@link useCompoundCollider}. */
export interface UseCompoundColliderOptions3D extends Omit<CompoundColliderOptions3D, "shapes"> {
  /** Primitive shapes of the body, added in this order. */
  shapes: UseCompoundShape3D[];
}

/**
 * Handle returned by {@link useCompoundCollider}.
 *
 * Holds the id of every shape collider, in the same order as `options.shapes`: from the
 * composable, its index in the actor. Call `remove()` to detach all shapes at once.
 */
export interface CompoundColliderHandle3D {
  /** Stable numeric IDs for each shape collider, in `options.shapes` order. */
  readonly colliderIds: readonly number[];
  /** Remove all shapes of this compound collider from the entity. */
  remove(): void;
}

/** Handle returned by {@link useHeightfieldCollider}. */
export interface HeightfieldColliderHandle3D extends BodyCollider {
  /**
   * Replace the heights, with the same `rows`, `cols` and scale. The array is copied. The
   * collider keeps its `colliderId`, `enabled`, material and filter. No-op after `remove()`.
   *
   * With no body in the world (in the factory, or while off) the heights are not checked: the
   * next build throws the code of a refused field. In the world, a refused field throws
   * `PHYSICS3D:INVALID_SHAPE` or `INVALID_COLLIDER` and the collider is out of the world until a
   * good `update()`, or a next build, which has the last good heights.
   *
   * @param newHeights - Row-major flat array of `rows × cols` height values.
   * @throws {GwenError} `PHYSICS3D:STALE_ENTITY` once the actor is gone.
   */
  update(newHeights: Float32Array): void;
}
