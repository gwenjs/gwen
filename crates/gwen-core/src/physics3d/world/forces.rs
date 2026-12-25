use super::*;

impl PhysicsWorld3D {
    // ── RFC-09: Continuous forces ──────────────────────────────────────────────

    /// Gives `push` the body of this slot and keeps its handle: the step that uses the force
    /// clears it. A disabled body takes none. `false` when the slot has no body.
    fn push_body(
        &mut self,
        _call: &str,
        entity_index: u32,
        push: impl FnOnce(&mut RigidBody),
    ) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!("{}(entity={}): no registered body", _call, entity_index);
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "{}(entity={}): body handle became invalid",
                _call,
                entity_index
            );
            return false;
        };
        if body.is_enabled() {
            push(body);
            self.forced_bodies.insert(handle);
        }
        true
    }

    /// Clears the forces and torques the last step used. No body is woken.
    ///
    /// `get_mut` on those bodies only: `iter_mut` would mark every body as modified.
    pub(super) fn clear_used_forces(&mut self) {
        for handle in self.forced_bodies.drain() {
            if let Some(body) = self.rigid_body_set.get_mut(handle) {
                body.reset_forces(false);
                body.reset_torques(false);
            }
        }
    }

    /// Apply a force to a dynamic body for one physics step.
    ///
    /// The next [`step`] with a delta above zero uses it, then clears it: call this before
    /// each step for a sustained push (e.g. thruster, wind). Calls before one step add up.
    /// A sleeping body wakes. A disabled body takes none.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `fx` — Force component along the world X axis (Newtons).
    /// * `fy` — Force component along the world Y axis (Newtons).
    /// * `fz` — Force component along the world Z axis (Newtons).
    ///
    /// # Returns
    /// `true` if a body is registered for `entity_index`, disabled or not.
    pub fn add_force(&mut self, entity_index: u32, fx: f32, fy: f32, fz: f32) -> bool {
        self.push_body("add_force", entity_index, |body| {
            body.add_force(Vector::new(fx, fy, fz), true);
        })
    }

    /// Apply a torque to a dynamic body for one physics step.
    ///
    /// The next [`step`] with a delta above zero uses it, then clears it: call this before
    /// each step for a sustained turn (e.g. spin-up). Calls before one step add up.
    /// A sleeping body wakes. A disabled body takes none.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `tx` — Torque component about the world X axis (Newton-metres).
    /// * `ty` — Torque component about the world Y axis (Newton-metres).
    /// * `tz` — Torque component about the world Z axis (Newton-metres).
    ///
    /// # Returns
    /// `true` if a body is registered for `entity_index`, disabled or not.
    pub fn add_torque(&mut self, entity_index: u32, tx: f32, ty: f32, tz: f32) -> bool {
        self.push_body("add_torque", entity_index, |body| {
            body.add_torque(Vector::new(tx, ty, tz), true);
        })
    }

    /// Apply a force at a world-space point of a dynamic body for one physics step.
    ///
    /// The force is decomposed by Rapier into a linear component and a torque about the
    /// body's centre of mass. Both last as long as a force of [`add_force`].
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `fx` — Force component along the world X axis (Newtons).
    /// * `fy` — Force component along the world Y axis (Newtons).
    /// * `fz` — Force component along the world Z axis (Newtons).
    /// * `px` — World-space application point X coordinate.
    /// * `py` — World-space application point Y coordinate.
    /// * `pz` — World-space application point Z coordinate.
    ///
    /// # Returns
    /// `true` if a body is registered for `entity_index`, disabled or not.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_force_at_point(
        &mut self,
        entity_index: u32,
        fx: f32,
        fy: f32,
        fz: f32,
        px: f32,
        py: f32,
        pz: f32,
    ) -> bool {
        self.push_body("add_force_at_point", entity_index, |body| {
            body.add_force_at_point(Vector::new(fx, fy, fz), Vector::new(px, py, pz), true);
        })
    }

    /// Override the gravity scale multiplier for a body.
    ///
    /// A scale of `1.0` means normal gravity; `0.0` makes the body weightless;
    /// negative values invert gravity for this body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `scale`        — Gravity multiplier to apply.
    ///
    /// # Returns
    /// `true` on success; `false` if the entity is not registered.
    pub fn set_gravity_scale(&mut self, entity_index: u32, scale: f32) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "set_gravity_scale(entity={}): no registered body",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "set_gravity_scale(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        body.set_gravity_scale(scale, true);
        true
    }

    /// Turn continuous collision detection (CCD) of a body on or off.
    ///
    /// A fast dynamic body already stops on fixed bodies. With CCD it also stops on
    /// kinematic and dynamic bodies, but not on another body that has CCD on.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `enabled`      — `true` to turn CCD on.
    ///
    /// # Returns
    /// `true` on success; `false` if the entity is not registered.
    pub fn set_ccd_enabled(&mut self, entity_index: u32, enabled: bool) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "set_ccd_enabled(entity={}): no registered body",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "set_ccd_enabled(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        body.enable_ccd(enabled);
        true
    }

    /// Read the current gravity scale multiplier of a body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Returns
    /// The gravity scale (`f32`), or `1.0` if the entity is not registered
    /// (matching Rapier's default).
    pub fn get_gravity_scale(&self, entity_index: u32) -> f32 {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            return 1.0;
        };
        let Some(body) = self.rigid_body_set.get(handle) else {
            return 1.0;
        };
        body.gravity_scale()
    }

    /// Additively lock translation axes for a body.
    ///
    /// Each `true` argument locks the corresponding translation axis.  Locks are
    /// **additive**: existing locks are preserved and the new ones are ORed in.
    /// To unlock axes, use Rapier's `set_locked_axes` directly or remove and
    /// re-add the body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `x` — Lock translation along the X axis when `true`.
    /// * `y` — Lock translation along the Y axis when `true`.
    /// * `z` — Lock translation along the Z axis when `true`.
    ///
    /// # Returns
    /// `true` on success; `false` if the entity is not registered.
    pub fn lock_translations(&mut self, entity_index: u32, x: bool, y: bool, z: bool) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "lock_translations(entity={}): no registered body",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "lock_translations(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        let mut new_axes = LockedAxes::empty();
        if x {
            new_axes |= LockedAxes::TRANSLATION_LOCKED_X;
        }
        if y {
            new_axes |= LockedAxes::TRANSLATION_LOCKED_Y;
        }
        if z {
            new_axes |= LockedAxes::TRANSLATION_LOCKED_Z;
        }
        let current = body.locked_axes();
        body.set_locked_axes(current | new_axes, true);
        true
    }

    /// Additively lock rotation axes for a body.
    ///
    /// Each `true` argument locks the corresponding rotation axis.  Locks are
    /// **additive**: existing locks are preserved and the new ones are ORed in.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `x` — Lock rotation about the X axis when `true`.
    /// * `y` — Lock rotation about the Y axis when `true`.
    /// * `z` — Lock rotation about the Z axis when `true`.
    ///
    /// # Returns
    /// `true` on success; `false` if the entity is not registered.
    pub fn lock_rotations(&mut self, entity_index: u32, x: bool, y: bool, z: bool) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "lock_rotations(entity={}): no registered body",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "lock_rotations(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        let mut new_axes = LockedAxes::empty();
        if x {
            new_axes |= LockedAxes::ROTATION_LOCKED_X;
        }
        if y {
            new_axes |= LockedAxes::ROTATION_LOCKED_Y;
        }
        if z {
            new_axes |= LockedAxes::ROTATION_LOCKED_Z;
        }
        let current = body.locked_axes();
        body.set_locked_axes(current | new_axes, true);
        true
    }

    /// Put a body to sleep or force it awake.
    ///
    /// Sleeping bodies are excluded from the simulation pipeline until disturbed,
    /// which can significantly reduce CPU cost for large numbers of settled
    /// objects.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `sleeping`     — `true` to put the body to sleep; `false` to wake it.
    ///
    /// # Returns
    /// `true` on success; `false` if the entity is not registered.
    pub fn set_body_sleeping(&mut self, entity_index: u32, sleeping: bool) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "set_body_sleeping(entity={}): no registered body",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "set_body_sleeping(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        if sleeping {
            body.sleep();
        } else {
            body.wake_up(true);
        }
        true
    }

    /// Query whether a body is currently sleeping.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Returns
    /// `true` if the body is sleeping; `false` if it is awake or not registered.
    pub fn is_body_sleeping(&self, entity_index: u32) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            return false;
        };
        let Some(body) = self.rigid_body_set.get(handle) else {
            return false;
        };
        body.is_sleeping()
    }

    /// Wake every dynamic body in the simulation.
    ///
    /// Useful after large scene changes (e.g. spawning objects, teleporting
    /// bodies) to ensure no body remains asleep when it should be simulated.
    pub fn wake_all(&mut self) {
        for (_, body) in self.rigid_body_set.iter_mut() {
            body.wake_up(true);
        }
    }

    /// Sets the number of additional solver iterations for the rigid body at `entity_index`.
    ///
    /// # Description
    /// Higher values improve simulation accuracy for fast-moving or heavily
    /// constrained bodies at the cost of extra CPU time per step.
    ///
    /// Maps from the TypeScript `Physics3DQualityPreset`:
    /// - `low`    → `0`
    /// - `medium` → `0`
    /// - `high`   → `1`
    /// - `ultra`  → `2`
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `iterations`   — Additional solver iterations stored for this body (0–16). A larger value is stored as 16.
    ///
    /// # Returns
    /// `true` on success, `false` if the entity has no registered body.
    pub fn set_body_solver_iterations(&mut self, entity_index: u32, iterations: u32) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!(
                "set_body_solver_iterations: unknown entity {}",
                entity_index
            );
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            return false;
        };
        body.set_additional_solver_iterations(
            (iterations as usize).min(MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS),
        );
        true
    }
}
