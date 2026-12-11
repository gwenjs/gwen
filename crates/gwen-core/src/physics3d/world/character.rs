use super::*;

impl PhysicsWorld3D {
    // ── RFC-09D: Character Controller ─────────────────────────────────────────

    /// Registers a [`KinematicCharacterController`] for the body at `entity_index`.
    ///
    /// The controller is configured from the supplied parameters and stored
    /// internally. Call [`character_controller_move`] every frame to drive the
    /// character, and [`remove_character_controller`] when the entity is
    /// destroyed.
    ///
    /// Inserting a second controller for the same entity replaces the first and keeps its slot.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index. The entity must already have a registered rigid body.
    /// * `step_height` — Maximum height (metres) the controller can step up onto. Pass `0.0` to disable auto-stepping.
    /// * `slope_limit` — Maximum climbable slope angle in **degrees**. Slopes steeper than this are treated as walls.
    /// * `skin_width` — Separation (metres) kept between the character shape and surfaces (`cc.offset`).
    ///   NaN and negative values are refused: parry asserts `amount >= 0.0` in `Aabb::loosened`
    ///   (`parry3d-0.31.1` `src/bounding_volume/aabb.rs:1004`) when the controller moves.
    /// * `snap_to_ground` — Distance (metres) to snap the character to the ground. Pass `0.0` to disable snapping.
    /// * `slide_on_steep_slopes` — When `true` the character slides along steep surfaces instead of stopping.
    /// * `apply_impulses_to_dynamic` — When `true` the controller pushes dynamic bodies it collides with.
    ///
    /// # Returns
    /// The assigned compact slot index (0 .. [`MAX_CC_ENTITIES`]). An entity that already has a
    /// controller keeps the slot it had.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when the entity has no registered rigid body,
    /// [`Physics3DError::InvalidCollider`] when `skin_width` is NaN or negative, and
    /// [`Physics3DError::CharacterControllerLimitReached`] when all [`MAX_CC_ENTITIES`] slots are
    /// taken. Every check runs before the first insert, so a refusal leaves the pool unchanged.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_character_controller(
        &mut self,
        entity_index: u32,
        step_height: f32,
        slope_limit: f32,
        skin_width: f32,
        snap_to_ground: f32,
        slide_on_steep_slopes: bool,
        apply_impulses_to_dynamic: bool,
    ) -> Result<u32, Physics3DError> {
        self.require_body(entity_index)?;
        check_cc_skin_width(skin_width)?;
        let slot = match self.cc_slot_indices.get(&entity_index).copied() {
            Some(existing) => existing,
            None => self.take_cc_slot()?,
        };
        // Impulse application to dynamic bodies is handled via
        // `solve_character_collision_impulses` in `character_controller_move`.
        let cc = KinematicCharacterController {
            offset: CharacterLength::Absolute(skin_width),
            slide: slide_on_steep_slopes,
            snap_to_ground: if snap_to_ground > 0.0 {
                Some(CharacterLength::Absolute(snap_to_ground))
            } else {
                None
            },
            max_slope_climb_angle: slope_limit.to_radians(),
            min_slope_slide_angle: slope_limit.to_radians(),
            autostep: if step_height > 0.0 {
                Some(CharacterAutostep {
                    max_height: CharacterLength::Absolute(step_height),
                    min_width: CharacterLength::Absolute(0.1),
                    include_dynamic_bodies: false,
                })
            } else {
                None
            },
            ..KinematicCharacterController::default()
        };
        self.cc_controllers
            .insert(entity_index, (cc, apply_impulses_to_dynamic));
        self.cc_slot_indices.insert(entity_index, slot);
        Ok(slot)
    }

    /// Takes a free controller slot: a recycled one first, then the next unused one.
    ///
    /// # Errors
    /// Returns [`Physics3DError::CharacterControllerLimitReached`] when none is left. A refusal
    /// changes nothing.
    fn take_cc_slot(&mut self) -> Result<u32, Physics3DError> {
        if let Some(recycled) = self.cc_free_slots.pop() {
            return Ok(recycled);
        }
        if self.next_cc_slot >= MAX_CC_ENTITIES as u32 {
            return Err(Physics3DError::CharacterControllerLimitReached {
                max: MAX_CC_ENTITIES as u32,
            });
        }
        let slot = self.next_cc_slot;
        self.next_cc_slot += 1;
        Ok(slot)
    }

    /// Number of registered character controllers.
    pub fn character_controller_count(&self) -> usize {
        self.cc_controllers.len()
    }

    /// Writes the not-grounded sentinel into one controller slot.
    /// `base` is `slot * CC_STATE_STRIDE`. The index is bounds-checked.
    fn write_cc_no_hit(&mut self, base: usize) {
        self.cc_state[base] = 0.0;
        self.cc_state[base + 1] = 0.0;
        self.cc_state[base + 2] = 1.0;
        self.cc_state[base + 3] = 0.0;
        self.cc_state[base + 4] = f32::from_bits(u32::MAX);
    }

    /// Writes one grounded contact into a controller slot.
    /// `base` is `slot * CC_STATE_STRIDE`. The index is bounds-checked.
    fn write_cc_hit(&mut self, base: usize, normal: Vector, ground_bits: u32) {
        self.cc_state[base] = 1.0;
        self.cc_state[base + 1] = normal.x;
        self.cc_state[base + 2] = normal.y;
        self.cc_state[base + 3] = normal.z;
        self.cc_state[base + 4] = f32::from_bits(ground_bits);
    }

    /// Moves the character controller for `entity_index` by `(vx, vy, vz) * dt`,
    /// resolving collisions against the scene.
    ///
    /// The resolved translation is applied to the body as a *kinematic
    /// next-position* update via [`RigidBody::set_next_kinematic_position`].
    /// The body must be `KinematicPositionBased` for Rapier to honour the
    /// update; the call is a no-op for other body types (Rapier ignores
    /// `set_next_kinematic_position` on dynamic bodies).
    ///
    /// [`step`] fills the broad phase. A move before the first step sees no colliders.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `vx/vy/vz`     — Desired velocity in world space (m/s).
    /// * `dt`           — Simulation time-step (seconds).
    ///
    /// Results are written to [`CC_STATE_BUFFER`] at the slot index assigned
    /// by [`add_character_controller`]. Buffer layout per slot (stride 5):
    /// `[grounded, normal_x, normal_y, normal_z, ground_entity_bits]`
    pub fn character_controller_move(
        &mut self,
        entity_index: u32,
        vx: f32,
        vy: f32,
        vz: f32,
        dt: f32,
    ) -> Result<(), Physics3DError> {
        let Some(&slot) = self.cc_slot_indices.get(&entity_index) else {
            return Err(Physics3DError::CharacterControllerNotFound { slot: entity_index });
        };
        let base = slot as usize * CC_STATE_STRIDE;

        let handle = self.require_body(entity_index)?;
        let Some((cc, apply_impulses)) = self.cc_controllers.get(&entity_index) else {
            return Err(Physics3DError::CharacterControllerNotFound { slot: entity_index });
        };
        let cc = *cc;
        let apply_impulses = *apply_impulses;
        let desired = Vector::new(vx * dt, vy * dt, vz * dt);
        let Some(body) = self.rigid_body_set.get(handle) else {
            self.write_cc_no_hit(base);
            return Ok(());
        };
        let position = *body.position();
        // Use the first collider attached to the body to determine the shape.
        let Some(collider_handle) = body.colliders().first().copied() else {
            debug_warn!(
                "character_controller_move: entity {} has no collider",
                entity_index
            );
            self.write_cc_no_hit(base);
            return Ok(());
        };
        let Some(collider) = self.collider_set.get(collider_handle) else {
            self.write_cc_no_hit(base);
            return Ok(());
        };
        // The mutable query pipeline borrows the collider set, so the shape is cloned (Arc).
        let shape = collider.shared_shape().clone();

        // Exclude the character's own body from collision queries so the
        // controller does not collide with itself.
        let filter = QueryFilter::default().exclude_rigid_body(handle);

        // Collect collisions for optional impulse application and ground detection.
        let mut collisions: Vec<rapier3d::control::CharacterCollision> = Vec::new();
        let movement = {
            let queries = self.broad_phase.as_query_pipeline(
                self.narrow_phase.query_dispatcher(),
                &self.rigid_body_set,
                &self.collider_set,
                filter,
            );
            cc.move_shape(dt, &queries, shape.as_ref(), &position, desired, |c| {
                collisions.push(c);
            })
        };

        // Apply impulses to dynamic bodies if requested.
        if apply_impulses && !collisions.is_empty() {
            // character_mass: use 1.0 as a sensible default (mass not stored per-CC).
            let mut queries = self.broad_phase.as_query_pipeline_mut(
                self.narrow_phase.query_dispatcher(),
                &mut self.rigid_body_set,
                &mut self.collider_set,
                filter,
            );
            cc.solve_character_collision_impulses(
                dt,
                &mut queries,
                shape.as_ref(),
                1.0,
                &collisions,
            );
        }

        // Write the resolved position back as a kinematic interpolation target.
        let Some(body_mut) = self.rigid_body_set.get_mut(handle) else {
            self.write_cc_no_hit(base);
            return Ok(());
        };
        let mut new_pos = *body_mut.position();
        new_pos.translation += movement.translation;
        body_mut.set_next_kinematic_position(new_pos);

        // ── Determine ground contact info and write to CC_STATE_BUFFER ────────
        if movement.grounded && !collisions.is_empty() {
            let col = &collisions[0];
            // `normal2` is the outward normal on the hit (ground) collider.
            let n = col.hit.normal2;
            let mut ground_entity_bits = GROUND_ENTITY_STATIC; // default: static world

            if let Some(col_ref) = self.collider_set.get(col.handle) {
                if let Some(rb_handle) = col_ref.parent() {
                    // Dynamic / kinematic body — look up entity index in O(1).
                    if let Some(&ent_idx) = self.handle_to_entity.get(&rb_handle) {
                        ground_entity_bits = ent_idx;
                    }
                }
                // else: static collider (no parent body) → keep GROUND_ENTITY_STATIC
            }

            self.write_cc_hit(base, n, ground_entity_bits);
        } else {
            self.write_cc_no_hit(base);
        }
        Ok(())
    }

    /// Removes the registered character controller for `entity_index` and frees its slot.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Errors
    /// Returns [`Physics3DError::CharacterControllerNotFound`] when no controller is registered
    /// for the entity. A refusal changes nothing.
    pub fn remove_character_controller(&mut self, entity_index: u32) -> Result<(), Physics3DError> {
        let Some(slot) = self.cc_slot_indices.remove(&entity_index) else {
            return Err(Physics3DError::CharacterControllerNotFound { slot: entity_index });
        };
        self.cc_controllers.remove(&entity_index);
        self.cc_free_slots.push(slot);
        Ok(())
    }
}
