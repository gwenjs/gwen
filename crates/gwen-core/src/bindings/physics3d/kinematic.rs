use super::super::{Engine, Physics3DError};
use super::body_found;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    /// Set the next kinematic position and orientation of a 3D body.
    ///
    /// Only affects bodies of kind `2` (KinematicPositionBased). Rapier
    /// interpolates from the current to the next position when computing
    /// collision response.
    ///
    /// Returns `Ok(true)` once the target is stored.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index.
    /// * `px/py/pz`        — Target world-space position.
    /// * `qx/qy/qz/qw`    — Target orientation as a unit quaternion (xyzw order).
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` when the slot has no body.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_set_kinematic_position(
        &mut self,
        entity_index: u32,
        px: f32,
        py: f32,
        pz: f32,
        qx: f32,
        qy: f32,
        qz: f32,
        qw: f32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(
            world.set_kinematic_position(entity_index, px, py, pz, qx, qy, qz, qw),
            entity_index,
        )
    }

    /// Integrate the positions of N 3D kinematic bodies in one WASM call.
    ///
    /// Each body `i` is moved by `(vx[i], vy[i], vz[i]) * dt`.
    /// Orientation is preserved. All slice lengths must be equal.
    ///
    /// # Arguments
    /// * `slots` — Entity indices.
    /// * `vx`, `vy`, `vz` — Velocity components in m/s.
    /// * `dt` — Delta time in seconds.
    ///
    /// # Returns
    /// Number of bodies updated.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] and `BUFFER_LENGTH_MISMATCH`
    /// (`PHYSICS3D:BUFFER_LENGTH_MISMATCH`) naming `vx`, `vy` or `vz` (checked in that order).
    /// No body moves on error.
    pub fn physics3d_bulk_step_kinematics(
        &mut self,
        slots: &[u32],
        vx: &[f32],
        vy: &[f32],
        vz: &[f32],
        dt: f32,
    ) -> Result<u32, Physics3DError> {
        let world = self.world3d_mut()?;
        world.bulk_step_kinematics(slots, vx, vy, vz, dt)
    }

    /// Integrate the orientations of N 3D kinematic bodies in one WASM call.
    ///
    /// Applies first-order quaternion integration to each body using the supplied
    /// angular velocity `(wx[i], wy[i], wz[i])` in rad/s. Position is preserved.
    ///
    /// # Arguments
    /// * `slots` — Entity indices.
    /// * `wx`, `wy`, `wz` — Angular velocity components in rad/s (world-space).
    /// * `dt` — Delta time in seconds.
    ///
    /// # Returns
    /// Number of bodies updated.
    ///
    /// # Errors
    /// Returns [`Physics3DError::WorldNotInitialized`] and `BUFFER_LENGTH_MISMATCH`
    /// (`PHYSICS3D:BUFFER_LENGTH_MISMATCH`) naming `wx`, `wy` or `wz` (checked in that order).
    /// No body moves on error.
    pub fn physics3d_bulk_step_kinematic_rotations(
        &mut self,
        slots: &[u32],
        wx: &[f32],
        wy: &[f32],
        wz: &[f32],
        dt: f32,
    ) -> Result<u32, Physics3DError> {
        let world = self.world3d_mut()?;
        world.bulk_step_kinematic_rotations(slots, wx, wy, wz, dt)
    }

    /// Apply a world-space angular (torque) impulse to a 3D body.
    ///
    /// Immediately changes the body's angular velocity. Wakes the body if
    /// sleeping. Returns `Ok(true)` once applied.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `ax/ay/az`     — Angular impulse vector (N·m·s).
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` when the slot has no body.
    pub fn physics3d_apply_angular_impulse(
        &mut self,
        entity_index: u32,
        ax: f32,
        ay: f32,
        az: f32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(
            world.apply_angular_impulse(entity_index, ax, ay, az),
            entity_index,
        )
    }
}
