use super::super::{Engine, Physics3DError};
use crate::physics3d::world::PhysicsWorld3D;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — Collider management ──────────────────────────────────────

    /// Attach an axis-aligned box collider to a 3D body.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index.
    /// * `half_x/y/z`     — Box half-extents (metres).
    /// * `offset_x/y/z`   — Local-space offset from the body origin.
    /// * `is_sensor`       — If `true`, collision response is suppressed; only events fire.
    /// * `friction`        — Surface friction coefficient (≥ 0).
    /// * `restitution`     — Bounciness coefficient (\[0, 1\]).
    /// * `layer_bits`      — Collision layer membership bitmask.
    /// * `mask_bits`       — Collision filter bitmask (which layers this collider hits).
    /// * `collider_id`     — Stable application-defined ID stored in collision events.
    /// * `one_way`         — Not `0`: bodies cross the collider from below and are held on its
    ///   upper side, the local Y side against gravity.
    /// * `density`         — Read on a sensor only, in kg/m³ on a body of the service. Left out
    ///   or `0`, the sensor weighs nothing beside a shape that weighs.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init`,
    /// [`Physics3DError::BodyNotFound`] when the entity has no body, and typed shape errors:
    /// INVALID_COLLIDER for a size, offset or coefficient that is not finite, a negative size, a value above `MAX_COLLIDER_MAGNITUDE`, or a sensor's `density` that is NaN, infinite or negative.
    /// COLLIDER_ALREADY_EXISTS when `(entity_index, collider_id)` is already registered; this is checked after the shape and values, and before anything is inserted.
    /// The world is unchanged on error. The success value is `true`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_box_collider(
        &mut self,
        entity_index: u32,
        half_x: f32,
        half_y: f32,
        half_z: f32,
        offset_x: f32,
        offset_y: f32,
        offset_z: f32,
        is_sensor: bool,
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
        collider_id: u32,
        one_way: Option<u32>,
        density: Option<f32>,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        let given = PhysicsWorld3D::sensor_density(is_sensor, density)?;
        world.add_box_collider(
            entity_index,
            half_x,
            half_y,
            half_z,
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        )?;
        world.set_added_density(entity_index, collider_id, given)?;
        world.set_one_way(entity_index, collider_id, one_way)?;
        Ok(true)
    }

    /// Attach a sphere collider to a 3D body.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index.
    /// * `radius`          — Sphere radius (metres).
    /// * `offset_x/y/z`   — Local-space offset from the body origin.
    /// * `is_sensor`       — If `true`, collision response is suppressed; only events fire.
    /// * `friction`        — Surface friction coefficient (≥ 0).
    /// * `restitution`     — Bounciness coefficient (\[0, 1\]).
    /// * `layer_bits`      — Collision layer membership bitmask.
    /// * `mask_bits`       — Collision filter bitmask.
    /// * `collider_id`     — Stable application-defined ID stored in collision events.
    /// * `one_way`         — Not `0`: bodies cross the collider from below and are held on its
    ///   upper side, the local Y side against gravity.
    /// * `density`         — Read on a sensor only, in kg/m³ on a body of the service. Left out
    ///   or `0`, the sensor weighs nothing beside a shape that weighs.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init`,
    /// [`Physics3DError::BodyNotFound`] when the entity has no body, and typed shape errors:
    /// INVALID_COLLIDER as for the box.
    /// COLLIDER_ALREADY_EXISTS when `(entity_index, collider_id)` is already registered; this is checked after the shape and values, and before anything is inserted.
    /// The world is unchanged on error. The success value is `true`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_sphere_collider(
        &mut self,
        entity_index: u32,
        radius: f32,
        offset_x: f32,
        offset_y: f32,
        offset_z: f32,
        is_sensor: bool,
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
        collider_id: u32,
        one_way: Option<u32>,
        density: Option<f32>,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        let given = PhysicsWorld3D::sensor_density(is_sensor, density)?;
        world.add_sphere_collider(
            entity_index,
            radius,
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        )?;
        world.set_added_density(entity_index, collider_id, given)?;
        world.set_one_way(entity_index, collider_id, one_way)?;
        Ok(true)
    }

    /// Attach a capsule collider to a 3D body.
    ///
    /// The capsule extends `±half_height` metres along its axis, Y by default, capped by
    /// hemispheres of `radius` metres.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index.
    /// * `radius`          — Hemisphere radius (metres).
    /// * `half_height`     — Half-length of the cylindrical shaft (metres).
    /// * `offset_x/y/z`   — Local-space offset from the body origin.
    /// * `is_sensor`       — If `true`, collision response is suppressed; only events fire.
    /// * `friction`        — Surface friction coefficient (≥ 0).
    /// * `restitution`     — Bounciness coefficient (\[0, 1\]).
    /// * `layer_bits`      — Collision layer membership bitmask.
    /// * `mask_bits`       — Collision filter bitmask.
    /// * `collider_id`     — Stable application-defined ID stored in collision events.
    /// * `one_way`         — Not `0`: bodies cross the collider from below and are held on its
    ///   upper side, the local Y side against gravity.
    /// * `axis`            — The capsule axis: `0` or absent Y, `1` X, `2` Z.
    /// * `density`         — Read on a sensor only, in kg/m³ on a body of the service. Left out
    ///   or `0`, the sensor weighs nothing beside a shape that weighs.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init`,
    /// [`Physics3DError::BodyNotFound`] when the entity has no body, and typed shape errors:
    /// INVALID_COLLIDER as for the box, and for an `axis` outside 0, 1, and 2.
    /// COLLIDER_ALREADY_EXISTS when `(entity_index, collider_id)` is already registered; this is checked after the shape and values, and before anything is inserted.
    /// The world is unchanged on error. The success value is `true`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_capsule_collider(
        &mut self,
        entity_index: u32,
        radius: f32,
        half_height: f32,
        offset_x: f32,
        offset_y: f32,
        offset_z: f32,
        is_sensor: bool,
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
        collider_id: u32,
        one_way: Option<u32>,
        axis: Option<u32>,
        density: Option<f32>,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        let given = PhysicsWorld3D::sensor_density(is_sensor, density)?;
        world.add_capsule_collider(
            entity_index,
            radius,
            half_height,
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
            axis,
        )?;
        world.set_added_density(entity_index, collider_id, given)?;
        world.set_one_way(entity_index, collider_id, one_way)?;
        Ok(true)
    }

    /// Attach a heightfield collider to a 3D fixed body.
    ///
    /// The heightfield is defined on a `rows × cols` grid. Pass a row-major
    /// `Float32Array` from JavaScript.
    ///
    /// # Arguments
    /// * `entity_index`  — ECS entity slot index.
    /// * `heights_flat`  — Row-major `Float32Array` of `rows × cols` heights.
    /// * `rows`          — Number of rows (Z axis).
    /// * `cols`          — Number of columns (X axis).
    /// * `scale_x`       — World-space width of the entire heightfield (metres).
    /// * `scale_y`       — World-space maximum height multiplier (metres).
    /// * `scale_z`       — World-space depth of the entire heightfield (metres).
    /// * `friction`      — Surface friction coefficient (≥ 0).
    /// * `restitution`   — Bounciness coefficient (\[0, 1\]).
    /// * `layer_bits`    — Collision layer membership bitmask.
    /// * `mask_bits`     — Collision filter bitmask.
    /// * `collider_id`   — Stable application-defined ID stored in collision events.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init`,
    /// [`Physics3DError::BodyNotFound`] when the entity has no body, and typed shape errors:
    /// INVALID_SHAPE for fewer than 2 rows or columns or a sample count that differs from `rows * cols`, and INVALID_COLLIDER.
    /// COLLIDER_ALREADY_EXISTS when `(entity_index, collider_id)` is already registered; this is checked after the shape and values, and before anything is inserted.
    /// The world is unchanged on error. The success value is `true`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_heightfield_collider(
        &mut self,
        entity_index: u32,
        heights_flat: &[f32],
        rows: u32,
        cols: u32,
        scale_x: f32,
        scale_y: f32,
        scale_z: f32,
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
        collider_id: u32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.add_heightfield_collider(
            entity_index,
            heights_flat,
            rows,
            cols,
            scale_x,
            scale_y,
            scale_z,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        )?;
        Ok(true)
    }

    /// Replace the height data of an existing heightfield collider.
    ///
    /// Atomically removes the old collider and inserts a new one with the
    /// provided height data. All other parameters (scale, friction, layers)
    /// must be re-supplied. The input is validated before the old collider is removed.
    ///
    /// # Arguments
    /// * `entity_index`  — ECS entity slot index.
    /// * `collider_id`   — Stable ID that was passed when the collider was created.
    /// * `heights_flat`  — Updated row-major `Float32Array` of `rows × cols` heights.
    /// * `rows`          — Number of rows (Z axis) — must match original.
    /// * `cols`          — Number of columns (X axis) — must match original.
    /// * `scale_x`       — World-space width (metres).
    /// * `scale_y`       — World-space height multiplier (metres).
    /// * `scale_z`       — World-space depth (metres).
    /// * `friction`      — Surface friction coefficient (≥ 0).
    /// * `restitution`   — Bounciness coefficient (\[0, 1\]).
    /// * `layer_bits`    — Collision layer membership bitmask.
    /// * `mask_bits`     — Collision filter bitmask.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init`,
    /// [`Physics3DError::BodyNotFound`] when the entity has no body, and typed shape errors:
    /// the same as `physics3d_add_heightfield_collider`; the old collider is kept on every error.
    /// The world is unchanged on error. The success value is `true`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_update_heightfield_collider(
        &mut self,
        entity_index: u32,
        collider_id: u32,
        heights_flat: &[f32],
        rows: u32,
        cols: u32,
        scale_x: f32,
        scale_y: f32,
        scale_z: f32,
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.update_heightfield_collider(
            entity_index,
            collider_id,
            heights_flat,
            rows,
            cols,
            scale_x,
            scale_y,
            scale_z,
            friction,
            restitution,
            layer_bits,
            mask_bits,
        )?;
        Ok(true)
    }

    /// Attach a triangle-mesh (trimesh) collider to a 3D body.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index.
    /// * `vertices`        — Flat vertex buffer `[x0,y0,z0, x1,y1,z1, ...]` (length multiple of 3).
    /// * `indices`         — Flat index buffer `[a0,b0,c0, ...]` (length multiple of 3).
    /// * `offset_x/y/z`   — Local-space offset from the body origin (metres).
    /// * `is_sensor`       — When `true`, collision response is suppressed; only events fire.
    /// * `friction`        — Surface friction coefficient (≥ 0).
    /// * `restitution`     — Bounciness coefficient (\[0, 1\]).
    /// * `layer_bits`      — Collision layer membership bitmask.
    /// * `mask_bits`       — Collision filter bitmask.
    /// * `collider_id`     — Stable application-defined ID stored in collision events.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init`,
    /// [`Physics3DError::BodyNotFound`] when the entity has no body, and typed shape errors:
    /// INVALID_MESH_BUFFER when `vertices` or `indices` is not a multiple of 3, INVALID_SHAPE for an empty mesh or an index past the vertex count, and INVALID_COLLIDER.
    /// COLLIDER_ALREADY_EXISTS when `(entity_index, collider_id)` is already registered; this is checked after the shape and values, and before anything is inserted.
    /// The world is unchanged on error. The success value is `true`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_mesh_collider(
        &mut self,
        entity_index: u32,
        vertices: &[f32],
        indices: &[u32],
        offset_x: f32,
        offset_y: f32,
        offset_z: f32,
        is_sensor: bool,
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
        collider_id: u32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.add_mesh_collider(
            entity_index,
            vertices,
            indices,
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        )?;
        world.set_added_density(entity_index, collider_id, None)?;
        Ok(true)
    }

    /// Rebuild a mesh collider with new geometry at runtime.
    ///
    /// Removes the collider identified by `(entity_index, collider_id)` from the Rapier3D
    /// world and re-inserts a new trimesh built from `vertices_flat` and `indices_flat`.
    /// If no matching collider exists, a new one is created (same result as calling
    /// `physics3d_add_mesh_collider`).
    ///
    /// The input is validated before the old collider is removed.
    ///
    /// # Arguments
    /// * `entity_index`  — ECS entity slot index.
    /// * `collider_id`   — Stable ID that was passed when the collider was created.
    /// * `vertices_flat` — New vertex positions `[x0,y0,z0, x1,y1,z1, ...]`.
    /// * `indices_flat`  — New triangle indices `[a0,b0,c0, ...]`.
    /// * `offset_x/y/z` — Local-space offset from the body origin.
    /// * `is_sensor`     — If `true`, collision response is suppressed; only events fire.
    /// * `friction`      — Surface friction coefficient (≥ 0).
    /// * `restitution`   — Bounciness coefficient (\[0, 1\]).
    /// * `layer_bits`    — Collision layer membership bitmask.
    /// * `mask_bits`     — Collision filter bitmask.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init`,
    /// [`Physics3DError::BodyNotFound`] when the entity has no body, and typed shape errors:
    /// the same as `physics3d_add_mesh_collider`; the old collider is kept on every error.
    /// The world is unchanged on error. The success value is `true`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_rebuild_mesh_collider(
        &mut self,
        entity_index: u32,
        collider_id: u32,
        vertices_flat: &[f32],
        indices_flat: &[u32],
        offset_x: f32,
        offset_y: f32,
        offset_z: f32,
        is_sensor: bool,
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.rebuild_mesh_collider(
            entity_index,
            collider_id,
            vertices_flat,
            indices_flat,
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
        )?;
        world.set_added_density(entity_index, collider_id, None)?;
        Ok(true)
    }

    /// Attach a convex-hull collider to a 3D body.
    ///
    /// The hull is computed with the fallible `try_convex_hull`; a degenerate cloud is refused
    /// instead of falling back to a sphere.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index.
    /// * `vertices`        — Flat vertex buffer `[x0,y0,z0, x1,y1,z1, ...]` (length multiple of 3).
    /// * `offset_x/y/z`   — Local-space offset from the body origin (metres).
    /// * `is_sensor`       — When `true`, collision response is suppressed; only events fire.
    /// * `friction`        — Surface friction coefficient (≥ 0).
    /// * `restitution`     — Bounciness coefficient (\[0, 1\]).
    /// * `density`         — Collider density (kg/m³). Applied to dynamic bodies.
    /// * `layer_bits`      — Collision layer membership bitmask.
    /// * `mask_bits`       — Collision filter bitmask.
    /// * `collider_id`     — Stable application-defined ID stored in collision events.
    /// * `preset_density`  — Not `0`: `density` is that of the preset or the default, so it is
    ///   left out for a sensor.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init`,
    /// [`Physics3DError::BodyNotFound`] when the entity has no body, and typed shape errors:
    /// `InvalidShape` (`PHYSICS3D:INVALID_SHAPE`) for fewer than 4 points or a cloud that
    /// `try_convex_hull` rejects, and INVALID_COLLIDER.
    /// COLLIDER_ALREADY_EXISTS when `(entity_index, collider_id)` is already registered; this is checked after the shape and values, and before anything is inserted.
    /// The world is unchanged on error. The success value is `true`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_convex_collider(
        &mut self,
        entity_index: u32,
        vertices: &[f32],
        offset_x: f32,
        offset_y: f32,
        offset_z: f32,
        is_sensor: bool,
        friction: f32,
        restitution: f32,
        density: f32,
        layer_bits: u32,
        mask_bits: u32,
        collider_id: u32,
        preset_density: Option<u32>,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.add_convex_collider(
            entity_index,
            vertices,
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            density,
            layer_bits,
            mask_bits,
            collider_id,
        )?;
        let given = (preset_density.unwrap_or(0) == 0).then_some(density);
        world.set_added_density(entity_index, collider_id, given)?;
        Ok(true)
    }

    /// Load a pre-baked BVH buffer as a trimesh collider.
    ///
    /// The `bvh_bytes` must have been produced by `build_bvh_buffer()` or
    /// `build_bvh_from_glb()` (the `build-tools` feature). Deserialising the
    /// pre-baked [`rapier3d::geometry::TriMesh`] costs ~2 ms vs ~50 ms for a
    /// fresh `trimesh()` build on large meshes.
    ///
    /// # Arguments
    /// * `entity_index`  — ECS entity slot index.
    /// * `bvh_bytes`     — Pre-baked BVH buffer produced by `build_bvh_buffer` or
    ///                     `build_bvh_from_glb` (GBVH header + bincode `TriMesh`).
    /// * `offset_x/y/z`  — Local-space offset from the body origin (metres).
    /// * `is_sensor`     — When `true`, collision response is suppressed; only events fire.
    /// * `friction`      — Surface friction coefficient (≥ 0).
    /// * `restitution`   — Bounciness coefficient (\[0, 1\]).
    /// * `layer_bits`    — Collision layer membership bitmask.
    /// * `mask_bits`     — Collision filter bitmask.
    /// * `collider_id`   — Stable application-defined collider ID.
    ///
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init`,
    /// [`Physics3DError::BodyNotFound`] when the entity has no body, and typed shape errors:
    /// BVH_LOAD_FAILED for a short buffer, a wrong magic, a Rapier version mismatch, an undecodable payload or an invalid decoded mesh, and INVALID_COLLIDER.
    /// COLLIDER_ALREADY_EXISTS when `(entity_index, collider_id)` is already registered; this is checked after the shape and values, and before anything is inserted.
    /// The world is unchanged on error. The success value is `true`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_load_bvh_collider(
        &mut self,
        entity_index: u32,
        bvh_bytes: &[u8],
        offset_x: f32,
        offset_y: f32,
        offset_z: f32,
        is_sensor: bool,
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
        collider_id: u32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.load_bvh_collider(
            entity_index,
            bvh_bytes,
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        )?;
        world.set_added_density(entity_index, collider_id, None)?;
        Ok(true)
    }

    // ─── Physics 3D — Live collider setters ────────────────────────────────────

    /// Set the friction and the restitution of collider `collider_id` of the body of
    /// `entity_index`. The new material holds from the next step, sleeping bodies included;
    /// the values the collider has already change nothing.
    ///
    /// # Errors
    /// [`Physics3DError::WorldNotInitialized`], then `INVALID_COLLIDER` for a value that is not
    /// finite, then [`Physics3DError::ColliderNotFound`]. The world is unchanged on error.
    pub fn physics3d_set_collider_material(
        &mut self,
        entity_index: u32,
        collider_id: u32,
        friction: f32,
        restitution: f32,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_collider_material(entity_index, collider_id, friction, restitution)
    }

    /// Set the groups collider `collider_id` of the body of `entity_index` is in (`membership`)
    /// and the groups it collides with (`filter`). Two colliders touch when one of them is in a
    /// group the other collides with.
    ///
    /// # Errors
    /// [`Physics3DError::WorldNotInitialized`] or [`Physics3DError::ColliderNotFound`].
    pub fn physics3d_set_collider_groups(
        &mut self,
        entity_index: u32,
        collider_id: u32,
        membership: u32,
        filter: u32,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_collider_groups(entity_index, collider_id, membership, filter)
    }

    /// Disable or enable collider `collider_id` of the body of `entity_index`. On a dormant
    /// body it takes effect when the body wakes. A dynamic body whose mass comes from its
    /// colliders only has none while they are disabled, and gravity does not pull it.
    ///
    /// # Errors
    /// [`Physics3DError::WorldNotInitialized`] or [`Physics3DError::ColliderNotFound`].
    pub fn physics3d_set_collider_enabled(
        &mut self,
        entity_index: u32,
        collider_id: u32,
        enabled: bool,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_collider_enabled(entity_index, collider_id, enabled)
    }

    /// Make collider `collider_id` of the body of `entity_index` a sensor, or solid again. The
    /// contact or overlap that goes away reports its end at the next step. Only the end of an
    /// overlap lowers the sensor state. A sensor made solid keeps its overlap with another sensor.
    ///
    /// # Errors
    /// [`Physics3DError::WorldNotInitialized`] or [`Physics3DError::ColliderNotFound`].
    pub fn physics3d_set_collider_sensor(
        &mut self,
        entity_index: u32,
        collider_id: u32,
        is_sensor: bool,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_collider_sensor(entity_index, collider_id, is_sensor)
    }

    /// Give collider `collider_id` of the body of `entity_index` a new shape: `kind` 0 is a box
    /// of half extents `a`, `b`, `c`, 1 a ball of radius `a`, 2 a capsule along Y of radius `a`
    /// and half height `b`. The rest of the collider stays. The mass follows at the next step,
    /// unless the body was built with its own.
    ///
    /// # Errors
    /// [`Physics3DError::WorldNotInitialized`], then `INVALID_COLLIDER` for an unknown kind or a
    /// size the kind reads that is not finite, negative or above `MAX_COLLIDER_MAGNITUDE`, then
    /// [`Physics3DError::ColliderNotFound`]. The world is unchanged on error.
    pub fn physics3d_set_collider_shape(
        &mut self,
        entity_index: u32,
        collider_id: u32,
        kind: u32,
        a: f32,
        b: f32,
        c: f32,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_collider_shape(entity_index, collider_id, kind, a, b, c)
    }

    /// Bulk-spawn N static box bodies in one call.
    ///
    /// Entity indices must be pre-allocated by the TypeScript caller via
    /// `engine.createEntity()`. This function creates the Rapier bodies and
    /// attaches box colliders in one Rust pass.
    ///
    /// Returns the number of bodies successfully created.
    ///
    /// # Arguments
    /// * `entity_indices`    — Pre-allocated ECS entity slot indices (one per body).
    /// * `positions_flat`    — Flat `[x0,y0,z0, x1,y1,z1, ...]` — `N × 3` f32 elements.
    /// * `half_extents_flat` — Either 3 floats (uniform) or `N × 3` floats (per-entity).
    /// * `friction`          — Surface friction coefficient (≥ 0).
    /// * `restitution`       — Bounciness coefficient (\[0, 1\]).
    /// * `layer_bits`        — Collision layer membership bitmask.
    /// * `mask_bits`         — Collision filter bitmask.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`]; `BUFFER_LENGTH_MISMATCH`
    /// (`PHYSICS3D:BUFFER_LENGTH_MISMATCH`) naming `positions` or `half_extents` when a buffer is
    /// shorter than `N * 3`; `BODY_ALREADY_EXISTS` (`PHYSICS3D:BODY_ALREADY_EXISTS`) when a slot is
    /// registered or listed twice; `INVALID_COLLIDER` for a refused position, extent or
    /// coefficient. Nothing is written on error.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_bulk_spawn_static_boxes(
        &mut self,
        entity_indices: &[u32],
        positions_flat: &[f32],
        half_extents_flat: &[f32],
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
    ) -> Result<u32, Physics3DError> {
        let world = self.world3d_mut()?;
        world.bulk_add_static_boxes(
            entity_indices,
            positions_flat,
            half_extents_flat,
            friction,
            restitution,
            layer_bits,
            mask_bits,
        )
    }

    /// Attach multiple primitive colliders to one 3D body in a single WASM call.
    ///
    /// The `shape_data` slice encodes 12 `f32` values per shape:
    /// `[shape_type, p0, p1, p2, density, offset_x, offset_y, offset_z, is_sensor, friction, restitution, collider_id]`
    ///
    /// `density` is read on a sensor only, in kg/m³ on a body of the service. `0` is none: the
    /// sensor weighs nothing beside a shape that weighs.
    ///
    /// Shape types: `0` = BOX, `1` = SPHERE, `2` = CAPSULE.
    ///
    /// `layer_bits` and `mask_bits` apply to all shapes in the batch.
    ///
    /// # Returns
    /// Number of colliders successfully inserted; `0` if the world is not
    /// initialised, the entity has no body, or `shape_data` is malformed.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`], [`Physics3DError::BodyNotFound`],
    /// `INVALID_COMPOUND` for a length that is not a multiple of 12 or an unknown shape type
    /// (refused, not skipped), and `INVALID_COLLIDER` for a refused size, offset, coefficient, sensor density or
    /// COLLIDER_ALREADY_EXISTS when a part id is already registered for the slot or repeats inside the buffer; nothing is inserted.
    /// id. Nothing is inserted on error.
    #[wasm_bindgen]
    pub fn physics3d_add_compound_collider(
        &mut self,
        entity_index: u32,
        shape_data: &[f32],
        layer_bits: u32,
        mask_bits: u32,
    ) -> Result<u32, Physics3DError> {
        let world = self.world3d_mut()?;
        world.add_compound_collider(entity_index, shape_data, layer_bits, mask_bits)
    }

    /// Remove a specific collider from a 3D body.
    ///
    /// Returns `Ok(true)` once the collider is removed. It never returns `Ok(false)`:
    /// a missing collider or an uninitialised world is an error, listed below.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `collider_id`  — Stable ID that was passed when the collider was created.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] before `physics3d_init` and
    /// [`Physics3DError::ColliderNotFound`] (`PHYSICS3D:COLLIDER_NOT_FOUND`) when no collider is
    /// registered under the pair.
    pub fn physics3d_remove_collider(
        &mut self,
        entity_index: u32,
        collider_id: u32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.remove_collider(entity_index, collider_id)?;
        Ok(true)
    }
}
