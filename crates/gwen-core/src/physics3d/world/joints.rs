use super::*;

/// The gain of a velocity motor, as in 2D: `max_force` is then its only limit.
const VELOCITY_GAIN: f32 = 1.0e6;

impl PhysicsWorld3D {
    // ── RFC-08: Joints ───────────────────────────────────────────────────────────

    /// Handles of the two bodies a joint connects.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] for the first of `a`, `b` that has no body.
    fn joint_bodies(
        &self,
        a: u32,
        b: u32,
    ) -> Result<(RigidBodyHandle, RigidBodyHandle), Physics3DError> {
        Ok((self.require_body(a)?, self.require_body(b)?))
    }

    /// Rapier handle of the joint registered under `id`.
    ///
    /// # Errors
    /// Returns [`Physics3DError::JointNotFound`] when no joint is registered for `id`.
    fn require_joint(&self, id: u32) -> Result<ImpulseJointHandle, Physics3DError> {
        self.joint_handles
            .get(&id)
            .copied()
            .ok_or(Physics3DError::JointNotFound { joint_id: id })
    }

    /// Allocate a new stable joint ID and store the handle.
    fn register_joint(&mut self, handle: ImpulseJointHandle) -> u32 {
        let id = self.next_joint_id;
        self.next_joint_id = self.next_joint_id.wrapping_add(1);
        self.joint_handles.insert(id, handle);
        id
    }

    /// Attach two bodies with a fixed (weld) joint at the given anchor points.
    ///
    /// # Arguments
    /// * `entity_a` / `entity_b` — ECS entity slot indices of the two bodies.
    /// * `ax/ay/az` — Anchor point on body A in body-A local space.
    /// * `bx/by/bz` — Anchor point on body B in body-B local space.
    ///
    /// # Returns
    /// Stable joint ID.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] for the first of `entity_a`, `entity_b` that has
    /// no body, checked before the values. Returns [`Physics3DError::InvalidJoint`] when a float
    /// is NaN or infinite. A refusal consumes no joint id and changes nothing.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_fixed_joint(
        &mut self,
        entity_a: u32,
        entity_b: u32,
        ax: f32,
        ay: f32,
        az: f32,
        bx: f32,
        by: f32,
        bz: f32,
    ) -> Result<u32, Physics3DError> {
        let (ha, hb) = self.joint_bodies(entity_a, entity_b)?;
        check_joint_values(&[ax, ay, az, bx, by, bz])?;
        let joint = FixedJointBuilder::new()
            .local_anchor1(Vector::new(ax, ay, az))
            .local_anchor2(Vector::new(bx, by, bz))
            .build();
        let handle = self.impulse_joint_set.insert(ha, hb, joint, true);
        Ok(self.register_joint(handle))
    }

    /// Attach two bodies with a revolute (hinge) joint.
    ///
    /// # Arguments
    /// * `entity_a` / `entity_b` — ECS entity slot indices.
    /// * `ax/ay/az` — Anchor on body A (local space).
    /// * `bx/by/bz` — Anchor on body B (local space).
    /// * `axis_x/y/z` — Rotation axis in world space (will be normalised).
    /// * `use_limits` — Enable angular limits.
    /// * `limit_min` / `limit_max` — Angular limits in radians (only if `use_limits`).
    ///
    /// # Returns
    /// Stable joint ID.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] for the first of `entity_a`, `entity_b` that has
    /// no body, checked before the values. Returns [`Physics3DError::InvalidJoint`] when a float
    /// is NaN or infinite. A refusal consumes no joint id and changes nothing.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_revolute_joint(
        &mut self,
        entity_a: u32,
        entity_b: u32,
        ax: f32,
        ay: f32,
        az: f32,
        bx: f32,
        by: f32,
        bz: f32,
        axis_x: f32,
        axis_y: f32,
        axis_z: f32,
        use_limits: bool,
        limit_min: f32,
        limit_max: f32,
    ) -> Result<u32, Physics3DError> {
        let (ha, hb) = self.joint_bodies(entity_a, entity_b)?;
        check_joint_values(&[ax, ay, az, bx, by, bz, axis_x, axis_y, axis_z])?;
        check_joint_limits(use_limits, [limit_min, limit_max])?;
        let raw = Vector::new(axis_x, axis_y, axis_z);
        let axis = if raw.length() > 1e-6 {
            raw.normalize()
        } else {
            Vector::Y
        };
        let mut builder = RevoluteJointBuilder::new(axis)
            .local_anchor1(Vector::new(ax, ay, az))
            .local_anchor2(Vector::new(bx, by, bz));
        if use_limits {
            builder = builder.limits([limit_min, limit_max]);
        }
        let handle = self.impulse_joint_set.insert(ha, hb, builder.build(), true);
        Ok(self.register_joint(handle))
    }

    /// Attach two bodies with a prismatic (slider) joint.
    ///
    /// # Arguments
    /// * `entity_a` / `entity_b` — ECS entity slot indices.
    /// * `ax/ay/az` — Anchor on body A (local space).
    /// * `bx/by/bz` — Anchor on body B (local space).
    /// * `axis_x/y/z` — Slide axis in world space (normalised).
    /// * `use_limits` — Enable translation limits.
    /// * `limit_min` / `limit_max` — Limits in metres.
    ///
    /// # Returns
    /// Stable joint ID.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] for the first of `entity_a`, `entity_b` that has
    /// no body, checked before the values. Returns [`Physics3DError::InvalidJoint`] when a float
    /// is NaN or infinite. A refusal consumes no joint id and changes nothing.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_prismatic_joint(
        &mut self,
        entity_a: u32,
        entity_b: u32,
        ax: f32,
        ay: f32,
        az: f32,
        bx: f32,
        by: f32,
        bz: f32,
        axis_x: f32,
        axis_y: f32,
        axis_z: f32,
        use_limits: bool,
        limit_min: f32,
        limit_max: f32,
    ) -> Result<u32, Physics3DError> {
        let (ha, hb) = self.joint_bodies(entity_a, entity_b)?;
        check_joint_values(&[ax, ay, az, bx, by, bz, axis_x, axis_y, axis_z])?;
        check_joint_limits(use_limits, [limit_min, limit_max])?;
        let raw = Vector::new(axis_x, axis_y, axis_z);
        let axis = if raw.length() > 1e-6 {
            raw.normalize()
        } else {
            Vector::X
        };
        let mut builder = PrismaticJointBuilder::new(axis)
            .local_anchor1(Vector::new(ax, ay, az))
            .local_anchor2(Vector::new(bx, by, bz));
        if use_limits {
            builder = builder.limits([limit_min, limit_max]);
        }
        let handle = self.impulse_joint_set.insert(ha, hb, builder.build(), true);
        Ok(self.register_joint(handle))
    }

    /// Attach two bodies with a ball (spherical) joint.
    ///
    /// # Arguments
    /// * `entity_a` / `entity_b` — ECS entity slot indices.
    /// * `ax/ay/az` — Anchor on body A (local space).
    /// * `bx/by/bz` — Anchor on body B (local space).
    ///
    /// # Returns
    /// Stable joint ID.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] for the first of `entity_a`, `entity_b` that has
    /// no body, checked before the values. Returns [`Physics3DError::InvalidJoint`] when a float
    /// is NaN or infinite. A refusal consumes no joint id and changes nothing.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_ball_joint(
        &mut self,
        entity_a: u32,
        entity_b: u32,
        ax: f32,
        ay: f32,
        az: f32,
        bx: f32,
        by: f32,
        bz: f32,
    ) -> Result<u32, Physics3DError> {
        let (ha, hb) = self.joint_bodies(entity_a, entity_b)?;
        check_joint_values(&[ax, ay, az, bx, by, bz])?;
        let joint = SphericalJointBuilder::new()
            .local_anchor1(Vector::new(ax, ay, az))
            .local_anchor2(Vector::new(bx, by, bz))
            .build();
        let handle = self.impulse_joint_set.insert(ha, hb, joint, true);
        Ok(self.register_joint(handle))
    }

    /// Attach two bodies with a spring joint.
    ///
    /// # Arguments
    /// * `entity_a` / `entity_b` — ECS entity slot indices.
    /// * `ax/ay/az` — Anchor on body A (local space).
    /// * `bx/by/bz` — Anchor on body B (local space).
    /// * `rest_length` — Natural length of the spring (metres).
    /// * `stiffness`   — Spring constant (N/m).
    /// * `damping`     — Damping coefficient (N·s/m).
    ///
    /// # Returns
    /// Stable joint ID.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] for the first of `entity_a`, `entity_b` that has
    /// no body, checked before the values. Returns [`Physics3DError::InvalidJoint`] when a float
    /// is NaN or infinite. A refusal consumes no joint id and changes nothing.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_spring_joint(
        &mut self,
        entity_a: u32,
        entity_b: u32,
        ax: f32,
        ay: f32,
        az: f32,
        bx: f32,
        by: f32,
        bz: f32,
        rest_length: f32,
        stiffness: f32,
        damping: f32,
    ) -> Result<u32, Physics3DError> {
        let (ha, hb) = self.joint_bodies(entity_a, entity_b)?;
        check_joint_values(&[ax, ay, az, bx, by, bz, rest_length, stiffness, damping])?;
        let joint = SpringJointBuilder::new(rest_length, stiffness, damping)
            .local_anchor1(Vector::new(ax, ay, az))
            .local_anchor2(Vector::new(bx, by, bz))
            .build();
        let handle = self.impulse_joint_set.insert(ha, hb, joint, true);
        Ok(self.register_joint(handle))
    }

    /// Remove a joint by its stable ID.
    ///
    /// # Arguments
    /// * `id` — Joint ID returned by `add_*_joint`.
    ///
    /// # Errors
    /// Returns [`Physics3DError::JointNotFound`] when no joint is registered for `id`.
    pub fn remove_joint(&mut self, id: u32) -> Result<(), Physics3DError> {
        let handle = self.require_joint(id)?;
        self.joint_handles.remove(&id);
        self.impulse_joint_set.remove(handle, true);
        Ok(())
    }

    /// Set a motor velocity target on a joint.
    ///
    /// A revolute joint turns around its axis, a prismatic joint slides along its axis. A ball
    /// and a spring joint turn around the x axis, and `max_force` is the gain of their motor,
    /// not a maximum. A fixed joint does not move.
    ///
    /// # Arguments
    /// * `id`        — Joint ID.
    /// * `velocity`  — Target speed: rad/s (revolute) or m/s (prismatic).
    /// * `max_force` — Maximum torque in N·m (revolute) or force in N (prismatic). A negative
    ///   value counts as 0.
    ///
    /// # Errors
    /// Returns [`Physics3DError::JointNotFound`] when no joint is registered for `id`, checked
    /// before the values. Returns [`Physics3DError::InvalidJoint`] when a float is NaN or
    /// infinite; the motor is left as it was.
    pub fn set_joint_motor_velocity(
        &mut self,
        id: u32,
        velocity: f32,
        max_force: f32,
    ) -> Result<(), Physics3DError> {
        let handle = self.require_joint(id)?;
        check_joint_values(&[velocity, max_force])?;
        let joint = self
            .impulse_joint_set
            .get_mut(handle, true)
            .ok_or(Physics3DError::JointNotFound { joint_id: id })?;
        match motor_axis(&joint.data) {
            Some(axis) => {
                joint.data.set_motor_velocity(axis, velocity, VELOCITY_GAIN);
                joint.data.set_motor_max_force(axis, max_force.max(0.0));
            }
            None => {
                let data = &mut joint.data;
                data.set_motor_velocity(JointAxis::AngX, velocity, max_force);
            }
        }
        Ok(())
    }

    /// Set a motor position target on a joint.
    ///
    /// The axes are those of [`Self::set_joint_motor_velocity`]. A velocity motor's maximum no
    /// longer applies after this call. With a `stiffness` and a `damping` of 0, a revolute joint
    /// brakes and a prismatic joint is not pushed.
    ///
    /// # Arguments
    /// * `id`         — Joint ID.
    /// * `target`     — Target angle (radians, from -PI to PI) or position (metres).
    /// * `stiffness`  — Pull toward the target. It does not depend on the mass (1/s²).
    /// * `damping`    — Brake on the speed. It does not depend on the mass (1/s).
    ///
    /// # Errors
    /// Returns [`Physics3DError::JointNotFound`] when no joint is registered for `id`, checked
    /// before the values. Returns [`Physics3DError::InvalidJoint`] when a float is NaN or
    /// infinite; the motor is left as it was.
    pub fn set_joint_motor_position(
        &mut self,
        id: u32,
        target: f32,
        stiffness: f32,
        damping: f32,
    ) -> Result<(), Physics3DError> {
        let handle = self.require_joint(id)?;
        check_joint_values(&[target, stiffness, damping])?;
        let joint = self
            .impulse_joint_set
            .get_mut(handle, true)
            .ok_or(Physics3DError::JointNotFound { joint_id: id })?;
        let free = motor_axis(&joint.data);
        let axis = free.unwrap_or(JointAxis::AngX);
        joint
            .data
            .set_motor_position(axis, target, stiffness, damping);
        if let Some(axis) = free {
            // Rapier makes a motor of 0 and 0 rigid: a hinge brakes, a slider is left alone.
            let idle = axis == JointAxis::LinX && stiffness.max(damping) <= f32::EPSILON;
            let max_force = if idle { 0.0 } else { f32::MAX };
            joint.data.set_motor_max_force(axis, max_force);
        }
        Ok(())
    }

    /// Before a step: Rapier would let a slowly driven body sleep. A disabled body is left as
    /// it is.
    pub(super) fn keep_driven_awake(&mut self) {
        for (_, joint) in self.impulse_joint_set.iter() {
            let data = &joint.data;
            let motor = motor_axis(data).and_then(|axis| data.motor(axis));
            let pushes = motor.is_some_and(|motor| {
                motor.max_force > 0.0 && (motor.target_vel != 0.0 || motor.stiffness > 0.0)
            });
            if !pushes || !data.is_enabled() {
                continue;
            }
            for handle in [joint.body1(), joint.body2()] {
                let body = self.rigid_body_set.get(handle);
                if body.is_some_and(|body| body.is_enabled()) {
                    self.island_manager
                        .wake_up(&mut self.rigid_body_set, handle, true);
                }
            }
        }
    }

    /// Enable or disable a joint (controls whether it generates contact forces).
    ///
    /// # Arguments
    /// * `id`      — Joint ID.
    /// * `enabled` — `true` to enable, `false` to disable.
    ///
    /// # Errors
    /// Returns [`Physics3DError::JointNotFound`] when no joint is registered for `id`.
    pub fn set_joint_enabled(&mut self, id: u32, enabled: bool) -> Result<(), Physics3DError> {
        let handle = self.require_joint(id)?;
        let joint = self
            .impulse_joint_set
            .get_mut(handle, true)
            .ok_or(Physics3DError::JointNotFound { joint_id: id })?;
        joint.data.set_enabled(enabled);
        Ok(())
    }
}

/// The free axis of a revolute or a prismatic joint. No other kind has a motor of its own.
fn motor_axis(data: &GenericJoint) -> Option<JointAxis> {
    match data.locked_axes {
        JointAxesMask::LOCKED_REVOLUTE_AXES => Some(JointAxis::AngX),
        JointAxesMask::LOCKED_PRISMATIC_AXES => Some(JointAxis::LinX),
        _ => None,
    }
}
