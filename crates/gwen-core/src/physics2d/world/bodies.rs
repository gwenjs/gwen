use super::*;

impl PhysicsWorld {
    /// Adds a rigid body to the simulation.
    ///
    /// A slot that already has a body is refused. The first body stays.
    pub fn add_rigid_body(
        &mut self,
        entity_index: u32,
        x: f32,
        y: f32,
        body_type: BodyType,
        opts: BodyOptions,
    ) -> Result<u32, Physics2DError> {
        if self.entity_to_body.contains_key(&entity_index) {
            return Err(Physics2DError::BodyAlreadyExists { slot: entity_index });
        }

        let mut builder = match body_type {
            BodyType::Fixed => RigidBodyBuilder::fixed(),
            BodyType::Dynamic => RigidBodyBuilder::dynamic()
                .additional_mass(opts.mass)
                .sleeping(false),
            BodyType::Kinematic => RigidBodyBuilder::kinematic_position_based(),
        };

        builder = builder
            .translation(Vector::new(x, y))
            .gravity_scale(opts.gravity_scale)
            .linear_damping(opts.linear_damping)
            .angular_damping(opts.angular_damping);

        let mut rb = builder.build();
        rb.wake_up(true);
        let ccd_enabled = opts.ccd_enabled.unwrap_or(self.global_ccd_enabled);
        rb.enable_ccd(ccd_enabled);
        if let Some(extra) = opts.additional_solver_iterations {
            rb.set_additional_solver_iterations(extra.min(MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS));
        }

        if body_type == BodyType::Dynamic {
            let (vx, vy) = opts.initial_velocity;
            if vx != 0.0 || vy != 0.0 {
                rb.set_linvel(Vector::new(vx, vy), true);
            }
        }

        let handle = self.rigid_body_set.insert(rb);
        self.track_ccd(handle, body_type, opts.ccd_enabled);
        let raw = handle.0.into_raw_parts().0;

        self.entity_to_body.insert(entity_index, handle);
        self.body_to_entity.insert(handle, entity_index);
        self.handle_by_raw.insert(raw, handle);

        Ok(raw)
    }

    /// Removes a rigid body and all its colliders from the simulation.
    pub fn remove_rigid_body(&mut self, entity_index: u32) {
        self.dormant_slots.remove(&entity_index);
        if let Some(handle) = self.entity_to_body.remove(&entity_index) {
            self.body_to_entity.remove(&handle);
            self.forget_ccd(handle);
            let raw = handle.0.into_raw_parts().0;
            self.handle_by_raw.remove(&raw);
            if let Some(body) = self.rigid_body_set.get(handle) {
                for collider in body.colliders() {
                    self.one_way_colliders.remove(collider);
                    self.chunk_boxes.remove(*collider);
                    if let Some(gone) = self.collider_set.get(*collider) {
                        let removed = &mut self.collision_events.removed;
                        removed.insert(*collider, gone.user_data);
                    }
                }
            }
            self.rigid_body_set.remove(
                handle,
                &mut self.island_manager,
                &mut self.collider_set,
                &mut self.impulse_joint_set,
                &mut self.multibody_joint_set,
                &mut self.soft_bodies,
                true,
            );
        }
    }

    /// Freezes (`dormant`) or unfreezes the body in this slot. A slot with no body does nothing.
    ///
    /// A freeze disables an enabled body and keeps its velocity. A body the step guard
    /// disabled is not recorded, so the wake leaves it disabled. The wake enables only a
    /// body this call froze, then wakes it with its velocity.
    pub fn set_body_dormant(&mut self, entity_index: u32, dormant: bool) {
        let Some(&handle) = self.entity_to_body.get(&entity_index) else {
            return;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            return;
        };
        if dormant {
            if body.is_enabled() {
                body.set_enabled(false);
                self.dormant_slots.insert(entity_index);
            }
        } else if self.dormant_slots.remove(&entity_index) {
            body.set_enabled(true);
            body.wake_up(true);
            // Rapier enables the colliders and counts their mass at the next step only. Do both
            // now: an impulse before it needs the mass of a collider added during the freeze.
            for &handle in body.colliders() {
                let Some(collider) = self.collider_set.get_mut(handle) else {
                    continue;
                };
                // Only one the caller disabled answers to an enable: the others follow the body.
                let mut own = collider.clone();
                own.set_enabled(true);
                if !own.is_enabled() {
                    collider.set_enabled(false);
                    collider.set_enabled(true);
                }
            }
            body.recompute_mass_properties_from_colliders(&self.collider_set);
            self.recount_mass(handle);
        }
    }

    /// Reports whether a rigid body is registered for this slot.
    pub fn contains_body(&self, entity_index: u32) -> bool {
        self.entity_to_body.contains_key(&entity_index)
    }

    /// Lock or unlock every rotation axis of the body in this slot.
    ///
    /// Rapier keeps the flag when a collider is attached later.
    /// An unknown slot returns [`Physics2DError::BodyNotFound`].
    pub fn lock_body_rotation(
        &mut self,
        entity_index: u32,
        fixed: bool,
    ) -> Result<(), Physics2DError> {
        let Some(&handle) = self.entity_to_body.get(&entity_index) else {
            return Err(Physics2DError::BodyNotFound { slot: entity_index });
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            return Err(Physics2DError::BodyNotFound { slot: entity_index });
        };
        body.lock_rotations(fixed, true);
        Ok(())
    }

    /// Get position and rotation of a body.
    pub fn get_position(&self, entity_index: u32) -> Option<(f32, f32, f32)> {
        self.entity_to_body.get(&entity_index).and_then(|&h| {
            self.rigid_body_set.get(h).map(|b| {
                let pos = b.translation();
                (pos.x, pos.y, b.rotation().angle())
            })
        })
    }

    /// Get linear velocity of a body.
    pub fn get_linear_velocity(&self, entity_index: u32) -> Option<(f32, f32)> {
        self.entity_to_body.get(&entity_index).and_then(|&h| {
            self.rigid_body_set.get(h).map(|b| {
                let vel = b.linvel();
                (vel.x, vel.y)
            })
        })
    }

    /// Whether the world put the body of this slot to sleep. `None` without one.
    pub fn is_body_sleeping(&self, entity_index: u32) -> Option<bool> {
        let &handle = self.entity_to_body.get(&entity_index)?;
        self.rigid_body_set.get(handle).map(RigidBody::is_sleeping)
    }

    /// Set the linear velocity of a dynamic 2D rigid body.
    ///
    /// Immediately overwrites the body's current velocity and wakes it if sleeping.
    /// Intended for **dynamic** bodies. For kinematic bodies, drive movement through
    /// [`set_kinematic_position`] or [`bulk_step_kinematics`] instead — calling this
    /// on a kinematic body is a no-op in Rapier2D's velocity-based kinematic mode.
    ///
    /// # Parameters
    /// * `entity_index` — Entity slot index.
    /// * `vx`, `vy`    — New linear velocity in metres per second.
    ///
    /// # Returns
    /// `true` if the body was found and updated; `false` if no rigid body is
    /// registered for this entity.
    pub fn set_linear_velocity(&mut self, entity_index: u32, vx: f32, vy: f32) -> bool {
        let Some(&handle) = self.entity_to_body.get(&entity_index) else {
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            return false;
        };
        body.set_linvel(Vector::new(vx, vy), true);
        true
    }

    /// Apply a linear impulse to a dynamic 2D rigid body.
    ///
    /// Instantly changes the body's velocity by `impulse / mass`. Wakes the
    /// body if sleeping. Intended for **dynamic** bodies only.
    ///
    /// # Parameters
    /// * `entity_index` — Entity slot index.
    /// * `ix`, `iy`    — Impulse vector in newton-seconds (kg·m/s).
    ///
    /// # Returns
    /// `true` if the body was found and updated; `false` if no rigid body is
    /// registered for this entity.
    pub fn apply_impulse(&mut self, entity_index: u32, ix: f32, iy: f32) -> bool {
        let Some(&handle) = self.entity_to_body.get(&entity_index) else {
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            return false;
        };
        body.apply_impulse(Vector::new(ix, iy), true);
        true
    }

    /// Set the next kinematic position and orientation of a 2D body.
    ///
    /// Only has an effect on bodies created with [`BodyType::Kinematic`].
    /// The change takes effect at the next [`PhysicsWorld::step`] call.
    ///
    /// # Parameters
    /// * `entity_index` — Entity slot.
    /// * `x`, `y` — Target world-space position in world units.
    /// * `angle` — Target orientation in radians.
    ///
    /// # Returns
    /// `true` if the body was found and updated; `false` otherwise.
    pub fn set_kinematic_position(
        &mut self,
        entity_index: u32,
        x: f32,
        y: f32,
        angle: f32,
    ) -> bool {
        let Some(&handle) = self.entity_to_body.get(&entity_index) else {
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            return false;
        };
        let pose = Pose::new(Vector::new(x, y), angle);
        body.set_next_kinematic_position(pose);
        true
    }

    /// Integrate the positions of N kinematic bodies in one pass.
    ///
    /// For each body at index `i`, computes:
    /// `new_pos = current_pos + (vx[i], vy[i]) * dt`
    /// and calls [`set_next_kinematic_position`] with the preserved current angle.
    ///
    /// Lengths of `slots`, `vx`, and `vy` must be equal. A mismatch returns
    /// before any body moves. A slot with no body, and a body that is fixed or
    /// dynamic, is skipped and left untouched.
    ///
    /// # Returns
    /// Number of kinematic bodies aimed.
    ///
    /// # Errors
    /// Returns [`Physics2DError::BufferLengthMismatch`] when `vx` or `vy`
    /// has a different length from `slots`. `vx` is checked first.
    pub fn bulk_step_kinematics(
        &mut self,
        slots: &[u32],
        vx: &[f32],
        vy: &[f32],
        dt: f32,
    ) -> Result<u32, Physics2DError> {
        if slots.len() != vx.len() {
            return Err(Physics2DError::BufferLengthMismatch {
                buffer: "vx",
                expected: bulk_len_u32(slots.len()),
                actual: bulk_len_u32(vx.len()),
            });
        }
        if slots.len() != vy.len() {
            return Err(Physics2DError::BufferLengthMismatch {
                buffer: "vy",
                expected: bulk_len_u32(slots.len()),
                actual: bulk_len_u32(vy.len()),
            });
        }
        let mut updated = 0u32;
        for i in 0..slots.len() {
            let Some(&handle) = self.entity_to_body.get(&slots[i]) else {
                continue;
            };
            let Some(body) = self.rigid_body_set.get_mut(handle) else {
                continue;
            };
            if !body.is_kinematic() {
                continue;
            }
            let pos = *body.position();
            let new_x = pos.translation.x + vx[i] * dt;
            let new_y = pos.translation.y + vy[i] * dt;
            let pose = Pose::new(Vector::new(new_x, new_y), pos.rotation.angle());
            body.set_next_kinematic_position(pose);
            updated += 1;
        }
        Ok(updated)
    }

    pub fn set_linear_damping(&mut self, entity_index: u32, damping: f32) {
        if let Some(&handle) = self.entity_to_body.get(&entity_index) {
            if let Some(body) = self.rigid_body_set.get_mut(handle) {
                body.set_linear_damping(damping);
            }
        }
    }

    fn body_mut(&mut self, slot: u32) -> Option<&mut RigidBody> {
        let &handle = self.entity_to_body.get(&slot)?;
        self.rigid_body_set.get_mut(handle)
    }

    /// Puts the body of `slot` at `(x, y)` with rotation `rot`. A kinematic body keeps the pose
    /// it was aimed at. Returns `false` without a body.
    pub fn set_body_pose(&mut self, slot: u32, x: f32, y: f32, rot: f32) -> bool {
        self.start_body_pose(slot, x, y, rot, false)
    }

    /// [`Self::set_body_pose`], where `aimed` also keeps an aim equal to the current pose.
    pub(crate) fn start_body_pose(
        &mut self,
        slot: u32,
        x: f32,
        y: f32,
        rot: f32,
        aimed: bool,
    ) -> bool {
        let Some(body) = self.body_mut(slot) else {
            return false;
        };
        let (here, aim) = (*body.position(), *body.next_position());
        body.set_position(Pose::new(Vector::new(x, y), rot), true);
        if body.is_kinematic() && (aimed || aim != here) {
            body.set_next_kinematic_position(aim);
        }
        true
    }

    /// Moves the body of `slot` to `(x, y)` at once and returns its rotation. A position that is
    /// not finite or is past [`MAX_WORLD_EXTENT`] (`x` first) is refused before the lookup.
    pub fn teleport_body(&mut self, slot: u32, x: f32, y: f32) -> Result<f32, Physics2DError> {
        for (field, value) in [("x", x), ("y", y)] {
            if !value.is_finite() || value.abs() > MAX_WORLD_EXTENT {
                return Err(Physics2DError::InvalidPosition { field, value });
            }
        }
        let Some(body) = self.body_mut(slot) else {
            return Err(Physics2DError::BodyNotFound { slot });
        };
        let rot = body.rotation().angle();
        body.set_position(Pose::new(Vector::new(x, y), rot), true);
        Ok(rot)
    }
}
