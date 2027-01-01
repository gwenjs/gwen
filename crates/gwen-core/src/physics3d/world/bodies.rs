use super::*;

/// `given`, with each axis whose bit is set in `keep` taken from `now`. Bit 0 = x, 1 = y, 2 = z.
fn keep_axes(now: Vector, [x, y, z]: [f32; 3], keep: u32) -> Vector {
    Vector::new(
        if keep & 1 == 0 { x } else { now.x },
        if keep & 2 == 0 { y } else { now.y },
        if keep & 4 == 0 { z } else { now.z },
    )
}

impl PhysicsWorld3D {
    // ── Body lifecycle ────────────────────────────────────────────────────────

    /// Register a new rigid body for the given entity index.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index used as the stable key.
    /// * `x`, `y`, `z`    — Initial world-space position.
    /// * `kind`            — `0` = Fixed, `1` = Dynamic, `2` = KinematicPositionBased.
    /// * `mass`            — Body mass in kg (only relevant for Dynamic bodies).
    /// * `linear_damping`  — Linear velocity damping coefficient (≥ 0).
    /// * `angular_damping` — Angular velocity damping coefficient (≥ 0).
    ///
    /// # Returns
    /// `true` if the body was created and registered. `false` if the entity
    /// index was already registered (no-op; call [`remove_body`] first).
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_body(
        &mut self,
        entity_index: u32,
        x: f32,
        y: f32,
        z: f32,
        kind: u8,
        mass: f32,
        linear_damping: f32,
        angular_damping: f32,
    ) -> bool {
        if self.entity_handles.contains_key(&entity_index) {
            debug_warn!(
                "add_body(entity={}): body already registered — ignoring duplicate registration",
                entity_index
            );
            return false;
        }

        let body_type = kind_to_body_type(kind);

        let mut builder = RigidBodyBuilder::new(body_type)
            .translation(Vector::new(x, y, z))
            .linear_damping(linear_damping)
            .angular_damping(angular_damping);

        // Apply mass only for dynamic bodies; fixed/kinematic bodies ignore it
        // in Rapier, but setting it explicitly keeps the API symmetric.
        if body_type == RigidBodyType::Dynamic {
            builder = builder.additional_mass(mass);
        }

        let handle = self.rigid_body_set.insert(builder.build());
        self.entity_handles.insert(entity_index, handle);
        self.handle_to_entity.insert(handle, entity_index);
        true
    }

    /// Remove the rigid body associated with the given entity index.
    ///
    /// Removes all attached colliders and clears any sensor state tracked for
    /// the entity.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Returns
    /// `true` if a body was found and removed, `false` if none was registered.
    pub fn remove_body(&mut self, entity_index: u32) -> bool {
        self.dormant_slots.remove(&entity_index);
        self.pending_poses.remove(&entity_index);
        if let Some(handle) = self.entity_handles.remove(&entity_index) {
            // Keep the reverse map in sync.
            self.handle_to_entity.remove(&handle);
            // Remove all collider handle entries that belong to this entity so
            // the map stays consistent with the collider set.
            self.collider_handles
                .retain(|&(eidx, _), _| eidx != entity_index);
            // Drop any sensor state for this entity.
            self.sensor_states
                .retain(|&(eidx, _), _| eidx != entity_index);

            // Remove all joints whose handle references this body.
            // Rapier auto-removes attached joints when a body is removed, so we only
            // need to clean the local map.
            self.joint_handles.retain(|_, &mut jh| {
                if let Some(joint) = self.impulse_joint_set.get(jh) {
                    joint.body1() != handle && joint.body2() != handle
                } else {
                    false
                }
            });

            if let Some(body) = self.rigid_body_set.get(handle) {
                for &collider in body.colliders() {
                    let events = &mut self.collision_events;
                    events.remember_removed(&self.collider_set, collider);
                }
            }

            self.rigid_body_set.remove(
                handle,
                &mut self.island_manager,
                &mut self.collider_set,
                &mut self.impulse_joint_set,
                &mut self.multibody_joint_set,
                &mut self.soft_bodies,
                // remove_attached_colliders = true
                true,
            );
            true
        } else {
            false
        }
    }

    /// Freezes (`dormant`) or unfreezes the body in this slot. A slot with no body does nothing.
    ///
    /// A freeze disables an enabled body and keeps its velocity. It drops the forces and
    /// torques no step has used yet. A body the step guard
    /// disabled is not recorded, so the wake leaves it disabled. A freeze drops the turn a hero
    /// waits for. The wake enables only a
    /// body this call froze, then wakes it with its velocity.
    pub fn set_body_dormant(&mut self, entity_index: u32, dormant: bool) {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            return;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            return;
        };
        if dormant {
            body.reset_forces(false);
            body.reset_torques(false);
            if body.is_enabled() {
                body.set_enabled(false);
                self.dormant_slots.insert(entity_index);
            }
            self.forget_face(entity_index);
        } else if self.dormant_slots.remove(&entity_index) {
            body.set_enabled(true);
            body.wake_up(true);
            self.recount_woken_mass(handle);
        }
    }

    /// Check whether a rigid body is currently registered for the entity.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    #[inline]
    pub fn has_body(&self, entity_index: u32) -> bool {
        self.entity_handles.contains_key(&entity_index)
    }

    // ── State read/write ──────────────────────────────────────────────────────

    /// Return the full rigid body state as a flat `Vec<f32>` of 13 elements.
    ///
    /// Layout: `[px, py, pz, qx, qy, qz, qw, vx, vy, vz, ax, ay, az]`
    ///
    /// - `px/py/pz` — world-space position (metres)
    /// - `qx/qy/qz/qw` — orientation as a unit quaternion
    /// - `vx/vy/vz` — linear velocity (m/s)
    /// - `ax/ay/az` — angular velocity (rad/s)
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Returns
    /// A 13-element `Vec<f32>`, or an empty `Vec` if the entity has no body.
    pub fn get_body_state(&self, entity_index: u32) -> Vec<f32> {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            return Vec::new();
        };
        let Some(body) = self.rigid_body_set.get(handle) else {
            return Vec::new();
        };

        let iso = body.position();
        let t = iso.translation;
        let q = iso.rotation;
        let lv = body.linvel();
        let av = body.angvel();

        vec![
            t.x, t.y, t.z, // position
            q.x, q.y, q.z, q.w, // quaternion (xyzw)
            lv.x, lv.y, lv.z, // linear velocity
            av.x, av.y, av.z, // angular velocity
        ]
    }

    /// Overwrite all state fields of an existing body in one call.
    ///
    /// This is more efficient than six separate setter calls when multiple
    /// fields need to be written at once (e.g. when teleporting an entity).
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `px/py/pz`     — New world-space position.
    /// * `qx/qy/qz/qw` — New orientation (must be a unit quaternion).
    /// * `vx/vy/vz`     — New linear velocity.
    /// * `ax/ay/az`     — New angular velocity.
    ///
    /// # Returns
    /// `true` on success, `false` if the entity has no registered body.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn set_body_state(
        &mut self,
        entity_index: u32,
        px: f32,
        py: f32,
        pz: f32,
        qx: f32,
        qy: f32,
        qz: f32,
        qw: f32,
        vx: f32,
        vy: f32,
        vz: f32,
        ax: f32,
        ay: f32,
        az: f32,
    ) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "set_body_state(entity={}): no registered body",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "set_body_state(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };

        // A written pose wins over the node pose of a body built without one.
        self.pending_poses.remove(&entity_index);
        let rotation = Rotation::from_xyzw(qx, qy, qz, qw).normalize();
        let iso = Pose::from_parts(Vector::new(px, py, pz), rotation);
        body.set_position(iso, true);
        body.set_linvel(Vector::new(vx, vy, vz), true);
        body.set_angvel(Vector::new(ax, ay, az), true);
        true
    }

    // ── Linear velocity ───────────────────────────────────────────────────────

    /// Return the linear velocity of a body as `[vx, vy, vz]`.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Returns
    /// A 3-element `Vec<f32>`, or an empty `Vec` if the entity has no body.
    pub fn get_linear_velocity(&self, entity_index: u32) -> Vec<f32> {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            return Vec::new();
        };
        let Some(body) = self.rigid_body_set.get(handle) else {
            return Vec::new();
        };
        let v = body.linvel();
        vec![v.x, v.y, v.z]
    }

    /// Set the linear velocity of a body.
    ///
    /// Wakes the body if it is sleeping.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `vx/vy/vz`     — New linear velocity (m/s).
    ///
    /// # Returns
    /// `true` on success, `false` if the entity has no registered body.
    pub fn set_linear_velocity(&mut self, entity_index: u32, vx: f32, vy: f32, vz: f32) -> bool {
        self.set_linear_velocity_keeping(entity_index, [vx, vy, vz], 0)
    }

    /// [`Self::set_linear_velocity`], with the axes of `keep` left as the body has them
    /// (bit 0 = x, 1 = y, 2 = z).
    pub(crate) fn set_linear_velocity_keeping(
        &mut self,
        entity_index: u32,
        velocity: [f32; 3],
        keep: u32,
    ) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "set_linear_velocity(entity={}): no registered body",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "set_linear_velocity(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        body.set_linvel(keep_axes(body.linvel(), velocity, keep), true);
        true
    }

    // ── Angular velocity ──────────────────────────────────────────────────────

    /// Return the angular velocity of a body as `[ax, ay, az]` (rad/s).
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Returns
    /// A 3-element `Vec<f32>`, or an empty `Vec` if the entity has no body.
    pub fn get_angular_velocity(&self, entity_index: u32) -> Vec<f32> {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            return Vec::new();
        };
        let Some(body) = self.rigid_body_set.get(handle) else {
            return Vec::new();
        };
        let a = body.angvel();
        vec![a.x, a.y, a.z]
    }

    /// Set the angular velocity of a body.
    ///
    /// Wakes the body if it is sleeping.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `ax/ay/az`     — New angular velocity (rad/s).
    ///
    /// # Returns
    /// `true` on success, `false` if the entity has no registered body.
    pub fn set_angular_velocity(&mut self, entity_index: u32, ax: f32, ay: f32, az: f32) -> bool {
        self.set_angular_velocity_keeping(entity_index, [ax, ay, az], 0)
    }

    /// [`Self::set_angular_velocity`], with the axes of `keep` left as the body has them
    /// (bit 0 = x, 1 = y, 2 = z).
    pub(crate) fn set_angular_velocity_keeping(
        &mut self,
        entity_index: u32,
        velocity: [f32; 3],
        keep: u32,
    ) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "set_angular_velocity(entity={}): no registered body",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "set_angular_velocity(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        body.set_angvel(keep_axes(body.angvel(), velocity, keep), true);
        true
    }

    // ── Impulse ───────────────────────────────────────────────────────────────

    /// Apply a world-space linear impulse to a body.
    ///
    /// The impulse is applied at the body's centre of mass and immediately
    /// changes its linear velocity. The body is woken if sleeping.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `ix/iy/iz`     — Impulse vector (N·s).
    ///
    /// # Returns
    /// `true` on success, `false` if the entity has no registered body.
    pub fn apply_impulse(&mut self, entity_index: u32, ix: f32, iy: f32, iz: f32) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!("apply_impulse(entity={}): no registered body", entity_index);
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "apply_impulse(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        body.apply_impulse(Vector::new(ix, iy, iz), true);
        true
    }

    /// Apply a world-space angular (torque) impulse to a dynamic body.
    ///
    /// The impulse immediately changes the body's angular velocity.
    /// The body is woken if sleeping.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `ax/ay/az`     — Angular impulse vector (N·m·s).
    ///
    /// # Returns
    /// `true` on success, `false` if the entity has no registered body.
    pub fn apply_angular_impulse(&mut self, entity_index: u32, ax: f32, ay: f32, az: f32) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "apply_angular_impulse(entity={}): no registered body",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "apply_angular_impulse(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        body.apply_torque_impulse(Vector::new(ax, ay, az), true);
        true
    }
}
