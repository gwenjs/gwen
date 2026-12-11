use super::*;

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

    /// Set a motor velocity target on a joint's primary rotational axis (AngX).
    ///
    /// Applies to revolute and prismatic joints. For other joint types the call
    /// is a no-op but still succeeds if the joint ID is valid.
    ///
    /// # Arguments
    /// * `id`        — Joint ID.
    /// * `velocity`  — Target angular / linear velocity (rad/s or m/s).
    /// * `max_force` — Maximum motor force / torque (N or N·m).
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
        joint
            .data
            .set_motor_velocity(JointAxis::AngX, velocity, max_force);
        Ok(())
    }

    /// Set a motor position target on a joint's primary rotational axis (AngX).
    ///
    /// # Arguments
    /// * `id`         — Joint ID.
    /// * `target`     — Target angle / position (radians or metres).
    /// * `stiffness`  — Spring stiffness (N·m/rad or N/m).
    /// * `damping`    — Damping coefficient (N·m·s/rad or N·s/m).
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
        joint
            .data
            .set_motor_position(JointAxis::AngX, target, stiffness, damping);
        Ok(())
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
