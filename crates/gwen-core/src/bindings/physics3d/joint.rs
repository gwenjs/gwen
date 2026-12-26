use super::super::{Engine, Physics3DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — Joints (RFC-08) ─────────────────────────────────────────

    /// Attach two bodies with a fixed (weld) joint.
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
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when either entity has no body. The error names
    /// the first one missing, `entity_a` before `entity_b`.
    /// `InvalidJoint` (`PHYSICS3D:INVALID_JOINT`) when an anchor, axis, spring value or used joint
    /// limit is NaN or infinite (a limit may be infinite on one side). The check runs after the
    /// body check.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_fixed_joint(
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
        let world = self.world3d_mut()?;
        world.add_fixed_joint(entity_a, entity_b, ax, ay, az, bx, by, bz)
    }

    /// Attach two bodies with a revolute (hinge) joint.
    ///
    /// # Arguments
    /// * `entity_a` / `entity_b` — ECS entity slot indices.
    /// * `ax/ay/az` — Anchor on body A (local space).
    /// * `bx/by/bz` — Anchor on body B (local space).
    /// * `axis_x/y/z` — Rotation axis (world space, normalised internally).
    /// * `use_limits` — Enable angular limits.
    /// * `limit_min` / `limit_max` — Angular limits in radians.
    ///
    /// # Returns
    /// Stable joint ID.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when either entity has no body. The error names
    /// the first one missing, `entity_a` before `entity_b`.
    /// `InvalidJoint` (`PHYSICS3D:INVALID_JOINT`) when an anchor, axis, spring value or used joint
    /// limit is NaN or infinite (a limit may be infinite on one side). The check runs after the
    /// body check.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_revolute_joint(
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
        let world = self.world3d_mut()?;
        world.add_revolute_joint(
            entity_a, entity_b, ax, ay, az, bx, by, bz, axis_x, axis_y, axis_z, use_limits,
            limit_min, limit_max,
        )
    }

    /// Attach two bodies with a prismatic (slider) joint.
    ///
    /// # Arguments
    /// * `entity_a` / `entity_b` — ECS entity slot indices.
    /// * `ax/ay/az` — Anchor on body A (local space).
    /// * `bx/by/bz` — Anchor on body B (local space).
    /// * `axis_x/y/z` — Slide axis (world space, normalised internally).
    /// * `use_limits` — Enable translation limits.
    /// * `limit_min` / `limit_max` — Limits in metres.
    ///
    /// # Returns
    /// Stable joint ID.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when either entity has no body. The error names
    /// the first one missing, `entity_a` before `entity_b`.
    /// `InvalidJoint` (`PHYSICS3D:INVALID_JOINT`) when an anchor, axis, spring value or used joint
    /// limit is NaN or infinite (a limit may be infinite on one side). The check runs after the
    /// body check.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_prismatic_joint(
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
        let world = self.world3d_mut()?;
        world.add_prismatic_joint(
            entity_a, entity_b, ax, ay, az, bx, by, bz, axis_x, axis_y, axis_z, use_limits,
            limit_min, limit_max,
        )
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
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when either entity has no body. The error names
    /// the first one missing, `entity_a` before `entity_b`.
    /// `InvalidJoint` (`PHYSICS3D:INVALID_JOINT`) when an anchor, axis, spring value or used joint
    /// limit is NaN or infinite (a limit may be infinite on one side). The check runs after the
    /// body check.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_ball_joint(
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
        let world = self.world3d_mut()?;
        world.add_ball_joint(entity_a, entity_b, ax, ay, az, bx, by, bz)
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
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when either entity has no body. The error names
    /// the first one missing, `entity_a` before `entity_b`.
    /// `InvalidJoint` (`PHYSICS3D:INVALID_JOINT`) when an anchor, axis, spring value or used joint
    /// limit is NaN or infinite (a limit may be infinite on one side). The check runs after the
    /// body check.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_spring_joint(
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
        let world = self.world3d_mut()?;
        world.add_spring_joint(
            entity_a,
            entity_b,
            ax,
            ay,
            az,
            bx,
            by,
            bz,
            rest_length,
            stiffness,
            damping,
        )
    }

    /// Remove a joint by its stable ID.
    ///
    /// # Arguments
    /// * `id` — Joint ID returned by `physics3d_add_*_joint`.
    ///
    /// # Returns
    /// `true` once the joint is removed.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `JointNotFound` (`PHYSICS3D:JOINT_NOT_FOUND`) when no joint is registered for `id`.
    pub fn physics3d_remove_joint(&mut self, id: u32) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.remove_joint(id)?;
        Ok(true)
    }

    /// Set a motor velocity target on a joint: the free axis of a revolute or prismatic joint,
    /// the x axis of a ball or spring joint, whose `max_force` is the gain and not a maximum.
    ///
    /// # Arguments
    /// * `id`        — Joint ID.
    /// * `velocity`  — Target speed: rad/s (revolute) or m/s (prismatic).
    /// * `max_force` — Maximum torque in N·m (revolute) or force in N (prismatic). A negative
    ///   value counts as 0.
    ///
    /// # Returns
    /// `true` once the motor is set.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `JointNotFound` (`PHYSICS3D:JOINT_NOT_FOUND`) when no joint is registered for `id`.
    /// `InvalidJoint` (`PHYSICS3D:INVALID_JOINT`) when a float is NaN or infinite. The check runs
    /// after the joint check.
    pub fn physics3d_set_joint_motor_velocity(
        &mut self,
        id: u32,
        velocity: f32,
        max_force: f32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_joint_motor_velocity(id, velocity, max_force)?;
        Ok(true)
    }

    /// Set a motor position target on a joint, on the axes of the velocity motor.
    ///
    /// # Arguments
    /// * `id`        — Joint ID.
    /// * `target`    — Target angle (radians, from -PI to PI) or position (metres).
    /// * `stiffness` — Pull toward the target (1/s²). It does not depend on the mass.
    /// * `damping`   — Brake on the speed (1/s). It does not depend on the mass.
    ///
    /// # Returns
    /// `true` once the motor is set.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `JointNotFound` (`PHYSICS3D:JOINT_NOT_FOUND`) when no joint is registered for `id`.
    /// `InvalidJoint` (`PHYSICS3D:INVALID_JOINT`) when a float is NaN or infinite. The check runs
    /// after the joint check.
    pub fn physics3d_set_joint_motor_position(
        &mut self,
        id: u32,
        target: f32,
        stiffness: f32,
        damping: f32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_joint_motor_position(id, target, stiffness, damping)?;
        Ok(true)
    }

    /// Enable or disable a joint.
    ///
    /// # Arguments
    /// * `id`      — Joint ID.
    /// * `enabled` — `true` to enable, `false` to disable.
    ///
    /// # Returns
    /// `true` once the joint is updated.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `JointNotFound` (`PHYSICS3D:JOINT_NOT_FOUND`) when no joint is registered for `id`.
    pub fn physics3d_set_joint_enabled(
        &mut self,
        id: u32,
        enabled: bool,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_joint_enabled(id, enabled)?;
        Ok(true)
    }
}
