use super::shapes::capsule_shape;
use super::*;

impl PhysicsWorld3D {
    /// Attach an axis-aligned box collider to the rigid body of an entity.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `half_x/y/z`  — Half-extents of the box (metres).
    /// * `offset_x/y/z`— Local-space offset from the body origin.
    /// * `is_sensor`   — If `true`, no physical response; only events.
    /// * `friction`    — Surface friction coefficient.
    /// * `restitution` — Bounciness coefficient.
    /// * `layer_bits`  — Collision layer bitmask.
    /// * `mask_bits`   — Collision filter bitmask.
    /// * `collider_id` — Stable ID stored in events and used as the map key.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when the entity has no body and
    /// [`Physics3DError::InvalidCollider`] when a size, offset or coefficient is not finite, a
    /// size is negative, or a size or offset exceeds [`MAX_COLLIDER_MAGNITUDE`].
    /// The world is unchanged on error.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_box_collider(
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
    ) -> Result<(), Physics3DError> {
        self.require_body(entity_index)?;
        check_collider_size(half_x)?;
        check_collider_size(half_y)?;
        check_collider_size(half_z)?;
        let builder = ColliderBuilder::cuboid(half_x, half_y, half_z);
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

    /// Attach a sphere collider to the rigid body of an entity.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `radius`       — Sphere radius (metres).
    /// * `offset_x/y/z`— Local-space offset from the body origin.
    /// * `is_sensor`    — If `true`, no physical response; only events.
    /// * `friction`     — Surface friction coefficient.
    /// * `restitution`  — Bounciness coefficient.
    /// * `layer_bits`   — Collision layer bitmask.
    /// * `mask_bits`    — Collision filter bitmask.
    /// * `collider_id`  — Stable ID stored in events and used as the map key.
    ///
    /// # Errors
    /// Same as [`Self::add_box_collider`], with `radius` as the size.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_sphere_collider(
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
    ) -> Result<(), Physics3DError> {
        self.require_body(entity_index)?;
        check_collider_size(radius)?;
        let builder = ColliderBuilder::ball(radius);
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

    /// Attach a capsule collider to the rigid body of an entity.
    ///
    /// The capsule extends `±half_height` metres from the centre along its axis,
    /// capped by hemispheres of `radius` metres.
    ///
    /// # Arguments
    /// * `entity_index`  — ECS entity slot index.
    /// * `radius`        — Hemisphere radius (metres).
    /// * `half_height`   — Half-height of the cylindrical shaft (metres).
    /// * `offset_x/y/z` — Local-space offset from the body origin.
    /// * `is_sensor`     — If `true`, no physical response; only events.
    /// * `friction`      — Surface friction coefficient.
    /// * `restitution`   — Bounciness coefficient.
    /// * `layer_bits`    — Collision layer bitmask.
    /// * `mask_bits`     — Collision filter bitmask.
    /// * `collider_id`   — Stable ID stored in events and used as the map key.
    /// * `axis`          — `0` or `None` along Y, `1` along X, `2` along Z.
    ///
    /// # Errors
    /// Same as [`Self::add_box_collider`], with `radius` and `half_height` as the sizes, and
    /// [`Physics3DError::InvalidCollider`] for another `axis`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_capsule_collider(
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
        axis: Option<u32>,
    ) -> Result<(), Physics3DError> {
        self.require_body(entity_index)?;
        check_collider_size(radius)?;
        check_collider_size(half_height)?;
        let shape = capsule_shape(axis.unwrap_or(0), radius, half_height)?;
        let builder = ColliderBuilder::new(shape);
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

    /// Remove a specific collider from the simulation.
    ///
    /// The rigid body the collider was attached to is not affected.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `collider_id`  — Stable ID that was passed when the collider was created.
    ///
    /// # Errors
    /// Returns [`Physics3DError::ColliderNotFound`] when no collider is registered under
    /// `(entity_index, collider_id)`.
    pub fn remove_collider(
        &mut self,
        entity_index: u32,
        collider_id: u32,
    ) -> Result<(), Physics3DError> {
        let key = (entity_index, collider_id);
        let Some(ch) = self.collider_handles.remove(&key) else {
            return Err(Physics3DError::ColliderNotFound {
                slot: entity_index,
                collider_id,
            });
        };
        // Also drop any sensor state for this specific collider.
        self.sensor_states.remove(&key);

        self.collision_events
            .remember_removed(&self.collider_set, ch);
        self.collider_set.remove(
            ch,
            &mut self.island_manager,
            &mut self.rigid_body_set,
            &mut self.soft_bodies,
            // wake_up = true so the parent body re-enters the active island.
            true,
        );
        if let Some(&body) = self.entity_handles.get(&entity_index) {
            self.recount_mass(body);
        }
        Ok(())
    }
}
