use super::*;

impl PhysicsWorld3D {
    /// Add multiple static box colliders in one call (bulk operation).
    ///
    /// Creates N fixed rigid bodies with cuboid colliders, one per entity index.
    /// This avoids N WASM round-trips for a single batch of static scenery.
    /// Everything is validated before the first body is created: either all N bodies are
    /// added or none.
    ///
    /// # Arguments
    /// * `entity_indices` — array of entity indices to attach bodies to.
    /// * `positions_flat` — flat array of `[x, y, z, x, y, z, ...]` coordinates (length must be ≥ n*3).
    /// * `half_extents_flat` — either 3 elements `[hx, hy, hz]` (uniform, applied to all),
    ///   or n*3 elements `[hx₀, hy₀, hz₀, hx₁, hy₁, hz₁, ...]` (per-entity).
    /// * `friction` — friction coefficient for all bodies.
    /// * `restitution` — restitution coefficient for all bodies.
    /// * `layer_bits` — collision layer bits for all bodies.
    /// * `mask_bits` — collision mask bits for all bodies.
    ///
    /// # Returns
    /// Number of bodies added. An empty batch returns 0.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BufferLengthMismatch`] naming `positions` or `half_extents`
    /// when a buffer is shorter than `n * 3`, [`Physics3DError::BodyAlreadyExists`] when a slot is
    /// registered or listed twice, and [`Physics3DError::InvalidCollider`] when a position,
    /// extent or coefficient is refused. Nothing is written on error.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn bulk_add_static_boxes(
        &mut self,
        entity_indices: &[u32],
        positions_flat: &[f32],
        half_extents_flat: &[f32],
        friction: f32,
        restitution: f32,
        layer_bits: u32,
        mask_bits: u32,
    ) -> Result<u32, Physics3DError> {
        let n = entity_indices.len();
        if n == 0 {
            return Ok(0);
        }

        let needed = n.saturating_mul(3);
        if positions_flat.len() < needed {
            return Err(buffer_mismatch("positions", needed, positions_flat.len()));
        }
        let uniform_extents = half_extents_flat.len() == 3;
        if !uniform_extents && half_extents_flat.len() < needed {
            return Err(buffer_mismatch(
                "half_extents",
                needed,
                half_extents_flat.len(),
            ));
        }

        let mut seen = FxHashSet::with_capacity_and_hasher(n, Default::default());
        for &slot in entity_indices {
            if self.entity_handles.contains_key(&slot) || !seen.insert(slot) {
                return Err(Physics3DError::BodyAlreadyExists { slot });
            }
        }

        check_collider_coefficient(friction)?;
        check_collider_coefficient(restitution)?;
        for &position in positions_flat.iter().take(needed) {
            check_collider_coordinate(position)?;
        }
        let extent_count = if uniform_extents { 3 } else { needed };
        for &extent in half_extents_flat.iter().take(extent_count) {
            check_collider_size(extent)?;
        }

        let groups = Self::make_interaction_groups(layer_bits, mask_bits);
        let mut count = 0u32;

        for i in 0..n {
            let px = positions_flat[i * 3];
            let py = positions_flat[i * 3 + 1];
            let pz = positions_flat[i * 3 + 2];
            let (hx, hy, hz) = if uniform_extents {
                (
                    half_extents_flat[0],
                    half_extents_flat[1],
                    half_extents_flat[2],
                )
            } else {
                (
                    half_extents_flat[i * 3],
                    half_extents_flat[i * 3 + 1],
                    half_extents_flat[i * 3 + 2],
                )
            };
            let entity_index = entity_indices[i];

            let rb = RigidBodyBuilder::fixed()
                .translation(Vector::new(px, py, pz))
                .build();
            let handle = self.rigid_body_set.insert(rb);
            self.entity_handles.insert(entity_index, handle);
            self.handle_to_entity.insert(handle, entity_index);

            let collider = ColliderBuilder::cuboid(hx, hy, hz)
                .collision_groups(groups)
                .friction(friction)
                .restitution(restitution)
                .user_data(pack_user_data(entity_index, 0))
                .active_events(ActiveEvents::COLLISION_EVENTS)
                .build();
            let ch =
                self.collider_set
                    .insert_with_parent(collider, handle, &mut self.rigid_body_set);
            self.collider_handles.insert((entity_index, 0), ch);
            count += 1;
        }
        Ok(count)
    }

    /// Attach multiple primitive colliders to one rigid body in a single call.
    ///
    /// This avoids N WASM round-trips for an N-shape compound body. Every part is validated
    /// before the first one is inserted: either all parts are added or none.
    ///
    /// # Buffer layout (12 `f32` per shape)
    /// `[shape_type, p0, p1, p2, density, offset_x, offset_y, offset_z, is_sensor, friction, restitution, collider_id]`
    /// - BOX (0):     `p0=half_x, p1=half_y, p2=half_z`
    /// - SPHERE (1):  `p0=radius, p1=p2=0`
    /// - CAPSULE (2): `p0=radius, p1=half_height, p2=0`
    ///
    /// `density` is that of a sensor, `0` for none. A solid's is not read.
    ///
    /// `shape_type` must be exactly 0, 1 or 2. `collider_id` must be finite and not negative;
    /// it is truncated to `u32`.
    ///
    /// # Returns
    /// Number of colliders inserted (0 for an empty buffer).
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when the entity has no body,
    /// [`Physics3DError::InvalidCompound`] when `shape_data.len()` is not a multiple of 12 or a
    /// part has an unknown shape type, and [`Physics3DError::InvalidCollider`] when a size, offset,
    /// coefficient or id is refused, and [`Physics3DError::ColliderAlreadyExists`] when a part id
    /// (truncated to `u32`) is already registered for the slot or repeats inside the buffer. Every
    /// part is checked against the registry and against the earlier parts before the first
    /// insert, so nothing is inserted on error.
    pub fn add_compound_collider(
        &mut self,
        entity_index: u32,
        shape_data: &[f32],
        layer_bits: u32,
        mask_bits: u32,
    ) -> Result<u32, Physics3DError> {
        const FLOATS_PER_SHAPE: usize = 12;
        self.require_body(entity_index)?;
        if !shape_data.len().is_multiple_of(FLOATS_PER_SHAPE) {
            return Err(Physics3DError::InvalidCompound {
                reason: InvalidCompoundReason::LengthNotMultipleOfStride,
            });
        }

        let mut parts = Vec::with_capacity(shape_data.len() / FLOATS_PER_SHAPE);
        for chunk in shape_data.as_chunks::<FLOATS_PER_SHAPE>().0 {
            parts.push(compound_part(chunk, layer_bits, mask_bits)?);
        }

        let mut seen = FxHashSet::with_capacity_and_hasher(parts.len(), Default::default());
        for (_, params) in &parts {
            self.require_free_collider_id(entity_index, params.collider_id)?;
            if !seen.insert(params.collider_id) {
                return Err(Physics3DError::ColliderAlreadyExists {
                    slot: entity_index,
                    collider_id: params.collider_id,
                });
            }
        }

        let count = u32::try_from(parts.len()).unwrap_or(u32::MAX);
        for (builder, params) in parts {
            self.insert_collider(entity_index, params, builder)?;
        }
        Ok(count)
    }
}
