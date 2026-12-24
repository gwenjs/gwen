use super::*;

impl PhysicsWorld3D {
    /// Attach a heightfield collider to a static body.
    ///
    /// The heightfield is defined on a rows × cols grid. Each cell value is a height in
    /// *local* Y-axis units — multiply by `scale_y` to get world-space metres.
    ///
    /// # Arguments
    /// * `entity_index`  — ECS entity slot index.
    /// * `heights_flat`  — Row-major flat array of `rows × cols` height values.
    /// * `rows`          — Number of rows (Z axis), at least 2.
    /// * `cols`          — Number of columns (X axis), at least 2.
    /// * `scale_x`       — World-space width of the entire heightfield (metres).
    /// * `scale_y`       — World-space maximum height multiplier (metres).
    /// * `scale_z`       — World-space depth of the entire heightfield (metres).
    /// * `friction`      — Surface friction coefficient.
    /// * `restitution`   — Bounciness coefficient.
    /// * `layer_bits`    — Collision layer membership bitmask.
    /// * `mask_bits`     — Collision filter bitmask.
    /// * `collider_id`   — Stable ID for event lookup.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when the entity has no body,
    /// [`Physics3DError::InvalidShape`] when `rows` or `cols` is below 2 or `heights_flat` does
    /// not hold exactly `rows * cols` samples (the product is computed with `checked_mul` on
    /// `u32`, so it cannot wrap on wasm32), [`Physics3DError::InvalidCollider`] when a
    /// height, scale or coefficient is refused, and [`Physics3DError::ColliderAlreadyExists`]
    /// when the id is registered. The world is unchanged on error.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_heightfield_collider(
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
    ) -> Result<(), Physics3DError> {
        self.require_body(entity_index)?;
        let builder = heightfield_builder(heights_flat, rows, cols, [scale_x, scale_y, scale_z])?;
        let params = ColliderParams {
            offset_x: 0.0,
            offset_y: 0.0,
            offset_z: 0.0,
            is_sensor: false,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        };
        self.insert_collider(entity_index, params, builder)
    }

    /// Replace the height data of an existing heightfield collider.
    ///
    /// Everything is validated first. Only then is the old collider removed
    /// by `(entity_index, collider_id)` and a new one inserted with the updated heights. If no
    /// collider is registered under that id, a new one is inserted.
    ///
    /// # Errors
    /// Same as [`Self::add_heightfield_collider`], except that an id that is already registered is
    /// replaced by design and never refused. On error the old collider is untouched.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn update_heightfield_collider(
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
    ) -> Result<(), Physics3DError> {
        self.require_body(entity_index)?;
        let builder = heightfield_builder(heights_flat, rows, cols, [scale_x, scale_y, scale_z])?;
        let params = ColliderParams {
            offset_x: 0.0,
            offset_y: 0.0,
            offset_z: 0.0,
            is_sensor: false,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        };
        check_collider_params(&params)?;
        if let Some(&ch) = self.collider_handles.get(&(entity_index, collider_id)) {
            self.collision_events
                .remember_removed(&self.collider_set, ch);
            self.collider_set.remove(
                ch,
                &mut self.island_manager,
                &mut self.rigid_body_set,
                &mut self.soft_bodies,
                false,
            );
            self.collider_handles.remove(&(entity_index, collider_id));
        }
        self.insert_collider(entity_index, params, builder)
    }

    /// Attach a triangle-mesh collider to a 3D body.
    ///
    /// `vertices_flat` must be a multiple of 3 floats (`[x0,y0,z0, x1,y1,z1, ...]`).
    /// `indices_flat` is read as triangles (`[a0,b0,c0, ...]`) and must also be a multiple of 3.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when the entity has no body,
    /// [`Physics3DError::InvalidMeshBuffer`] when `vertices_flat` or `indices_flat` is not a
    /// multiple of 3 (`actual` is the length of the buffer that failed; positions are checked
    /// first), [`Physics3DError::InvalidShape`] when there is no vertex or no triangle or an index
    /// is not below the vertex count, [`Physics3DError::InvalidCollider`] when a vertex, offset or
    /// coefficient is refused, and [`Physics3DError::ColliderAlreadyExists`] when the id is
    /// registered. The world is unchanged on error.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_mesh_collider(
        &mut self,
        entity_index: u32,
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
        collider_id: u32,
    ) -> Result<(), Physics3DError> {
        self.require_body(entity_index)?;
        let builder = trimesh_builder(vertices_flat, indices_flat)?;
        let params = ColliderParams {
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        };
        self.insert_collider(entity_index, params, builder)
    }

    /// Rebuild an existing mesh collider with new geometry.
    ///
    /// Everything is validated first. Only then is the old collider removed and a fresh trimesh
    /// inserted. If no collider with the given `(entity_index, collider_id)` pair exists, a new
    /// one is inserted (same behaviour as [`Self::add_mesh_collider`]).
    ///
    /// # Arguments
    /// * `entity_index`   — ECS entity slot index.
    /// * `collider_id`    — Stable collider ID (same one originally passed to `add_mesh_collider`).
    /// * `vertices_flat`  — New vertex positions `[x0,y0,z0, x1,y1,z1, ...]`.
    /// * `indices_flat`   — New triangle indices `[a0,b0,c0, ...]`.
    /// * `offset_x/y/z`  — Local-space offset from the body origin.
    /// * `is_sensor`      — If `true`, no physical response; only events.
    /// * `friction`       — Surface friction coefficient.
    /// * `restitution`    — Bounciness coefficient.
    /// * `layer_bits`     — Collision layer bitmask.
    /// * `mask_bits`      — Collision filter bitmask.
    ///
    /// # Errors
    /// Same as [`Self::add_mesh_collider`], except that an id that is already registered is
    /// replaced by design and never refused. On error the old collider is untouched.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn rebuild_mesh_collider(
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
    ) -> Result<(), Physics3DError> {
        self.require_body(entity_index)?;
        let builder = trimesh_builder(vertices_flat, indices_flat)?;
        let params = ColliderParams {
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        };
        check_collider_params(&params)?;
        // Remove the existing collider if present.
        if let Some(&ch) = self.collider_handles.get(&(entity_index, collider_id)) {
            self.collision_events
                .remember_removed(&self.collider_set, ch);
            self.collider_set.remove(
                ch,
                &mut self.island_manager,
                &mut self.rigid_body_set,
                &mut self.soft_bodies,
                // wake_up = true: re-activate the parent body after geometry change.
                true,
            );
            self.collider_handles.remove(&(entity_index, collider_id));
            self.sensor_states.remove(&(entity_index, collider_id));
        }
        self.insert_collider(entity_index, params, builder)
    }

    /// Attach a convex-hull collider to a 3D body.
    ///
    /// `vertices_flat` must hold at least 4 points (`[x0,y0,z0, x1,y1,z1, ...]`); a trailing
    /// partial point is dropped. The hull is computed with parry's fallible
    /// `try_convex_hull`, which returns a typed `ConvexDegenerate` error on degenerate input.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when the entity has no body,
    /// [`Physics3DError::InvalidShape`] with `ConvexTooFewPoints` below 4 points or
    /// `ConvexDegenerate` when parry's `try_convex_hull` rejects the points (collinear, duplicated, or
    /// an extreme aspect ratio such as `1e9` against `1`; coplanar points that parry accepts stay
    /// accepted),
    /// [`Physics3DError::InvalidCollider`] when a coordinate, the density, an offset or a
    /// coefficient is refused, and [`Physics3DError::ColliderAlreadyExists`] when the id is
    /// registered. The world is unchanged on error.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_convex_collider(
        &mut self,
        entity_index: u32,
        vertices_flat: &[f32],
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
    ) -> Result<(), Physics3DError> {
        self.require_body(entity_index)?;
        let builder = convex_builder(vertices_flat, density)?;
        let params = ColliderParams {
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        };
        self.insert_collider(entity_index, params, builder)
    }

    /// Load a pre-baked BVH buffer as a trimesh collider.
    ///
    /// The buffer must have been produced by `build_bvh_buffer()` or
    /// `build_bvh_from_glb()` (both in the `build-tools` feature). Deserialising
    /// the pre-baked [`rapier3d::geometry::TriMesh`] costs ~2 ms vs ~50 ms for a
    /// fresh `trimesh()` construction on large meshes.
    ///
    /// # Format
    /// `[4: "GBVH"][2: rapier_major u16 LE][2: rapier_minor u16 LE][N: bincode(TriMesh)]`
    ///
    /// The version words must equal [`RAPIER_VERSION`](crate::physics3d::RAPIER_VERSION). A
    /// different pair is [`BvhLoadReason::VersionMismatch`]. The decoded mesh is checked before
    /// it is used: at least one triangle, finite bounded vertices, every triangle index below the
    /// vertex count and every BVH leaf below the triangle count. The inner BVH node links,
    /// topology and pseudo-normals come from the bytes and are trusted: the buffer is expected to
    /// come from the build tool.
    ///
    /// # Arguments
    /// * `entity_index`  — ECS entity slot index.
    /// * `bvh_bytes`     — Pre-baked BVH buffer (GBVH header + bincode `TriMesh`).
    /// * `offset_x/y/z`  — Local-space offset from the body origin (metres).
    /// * `is_sensor`     — When `true`, collision response is suppressed; only events fire.
    /// * `friction`      — Surface friction coefficient.
    /// * `restitution`   — Bounciness coefficient.
    /// * `layer_bits`    — Collision layer membership bitmask.
    /// * `mask_bits`     — Collision filter bitmask.
    /// * `collider_id`   — Stable application-defined collider ID.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when the entity has no body,
    /// [`Physics3DError::BvhLoadFailed`] with `TooShort`, `BadMagic`, `VersionMismatch`,
    /// `DecodeFailed` or `InvalidMesh`, [`Physics3DError::InvalidCollider`] for an offset or
    /// coefficient, and
    /// [`Physics3DError::ColliderAlreadyExists`] when the id is registered.
    /// The world is unchanged on error.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn load_bvh_collider(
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
    ) -> Result<(), Physics3DError> {
        self.require_body(entity_index)?;
        let builder = bvh_builder(bvh_bytes)?;
        let params = ColliderParams {
            offset_x,
            offset_y,
            offset_z,
            is_sensor,
            friction,
            restitution,
            layer_bits,
            mask_bits,
            collider_id,
        };
        self.insert_collider(entity_index, params, builder)
    }
}
