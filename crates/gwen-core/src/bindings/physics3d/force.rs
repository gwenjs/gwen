use super::super::{Engine, Physics3DError};
use super::body_found;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — RFC-09: Forces, torques, gravity scale, locks, sleep ────

    /// Apply a force to a dynamic body for one physics step.
    ///
    /// The next step with a delta above zero uses it, once. Calls before one step add up.
    /// A sleeping body wakes. A disabled body takes none and the call succeeds.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `fx` / `fy` / `fz` — Force vector in world space (Newtons).
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_add_force(
        &mut self,
        entity_index: u32,
        fx: f32,
        fy: f32,
        fz: f32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(world.add_force(entity_index, fx, fy, fz), entity_index)
    }

    /// Apply a torque to a dynamic body for one physics step.
    ///
    /// The next step with a delta above zero uses it, once. Calls before one step add up.
    /// A sleeping body wakes. A disabled body takes none and the call succeeds.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `tx` / `ty` / `tz` — Torque vector in world space (Newton-metres).
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_add_torque(
        &mut self,
        entity_index: u32,
        tx: f32,
        ty: f32,
        tz: f32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(world.add_torque(entity_index, tx, ty, tz), entity_index)
    }

    /// Apply a force at a world-space point of a dynamic body for one physics step.
    ///
    /// The next step with a delta above zero uses it, once. Calls before one step add up.
    /// A sleeping body wakes. A disabled body takes none and the call succeeds.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index of the target body.
    /// * `fx` / `fy` / `fz` — Force vector (Newtons).
    /// * `px` / `py` / `pz` — World-space application point.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` when the slot has no body.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_force_at_point(
        &mut self,
        entity_index: u32,
        fx: f32,
        fy: f32,
        fz: f32,
        px: f32,
        py: f32,
        pz: f32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(
            world.add_force_at_point(entity_index, fx, fy, fz, px, py, pz),
            entity_index,
        )
    }

    /// Set the gravity scale multiplier for a body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `scale` — Gravity multiplier (`0.0` = weightless, `1.0` = normal).
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_set_gravity_scale(
        &mut self,
        entity_index: u32,
        scale: f32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(world.set_gravity_scale(entity_index, scale), entity_index)
    }

    /// Turn continuous collision detection (CCD) of a body on or off.
    ///
    /// A fast body already stops on static bodies. With CCD it also stops on kinematic and
    /// dynamic bodies, but not on another body that has CCD on.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `enabled` — `true` to turn CCD on.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_set_ccd_enabled(
        &mut self,
        entity_index: u32,
        enabled: bool,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(world.set_ccd_enabled(entity_index, enabled), entity_index)
    }

    /// Read the current gravity scale multiplier of a body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// Returns the multiplier.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_get_gravity_scale(&self, entity_index: u32) -> Result<f32, Physics3DError> {
        let world = self.world3d()?;
        if !world.has_body(entity_index) {
            return Err(Physics3DError::BodyNotFound { slot: entity_index });
        }
        Ok(world.get_gravity_scale(entity_index))
    }

    /// Additively lock translation axes for a body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `x` / `y` / `z` — Lock each axis when `true`.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_lock_translations(
        &mut self,
        entity_index: u32,
        x: bool,
        y: bool,
        z: bool,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(world.lock_translations(entity_index, x, y, z), entity_index)
    }

    /// Additively lock rotation axes for a body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `x` / `y` / `z` — Lock rotation about each axis when `true`.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_lock_rotations(
        &mut self,
        entity_index: u32,
        x: bool,
        y: bool,
        z: bool,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(world.lock_rotations(entity_index, x, y, z), entity_index)
    }

    /// Put a body to sleep (`sleeping = true`) or force it awake (`sleeping = false`).
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `sleeping`     — Desired sleep state.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_set_body_sleeping(
        &mut self,
        entity_index: u32,
        sleeping: bool,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(
            world.set_body_sleeping(entity_index, sleeping),
            entity_index,
        )
    }

    /// Return whether a body is currently sleeping.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// Returns `true` when the body sleeps.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_is_body_sleeping(&self, entity_index: u32) -> Result<bool, Physics3DError> {
        let world = self.world3d()?;
        if !world.has_body(entity_index) {
            return Err(Physics3DError::BodyNotFound { slot: entity_index });
        }
        Ok(world.is_body_sleeping(entity_index))
    }

    /// Wake every dynamic body in the simulation.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    pub fn physics3d_wake_all(&mut self) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.wake_all();
        Ok(())
    }

    /// Sets additional per-body solver iterations for better simulation accuracy.
    ///
    /// A value of `0` uses the world-level default. Higher values increase accuracy
    /// for fast-moving or heavily constrained bodies at additional CPU cost.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `iterations`   — Number of additional iterations (0 = world default).
    ///
    /// # Returns
    /// `Ok(true)` once the iteration count is stored.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_set_body_solver_iterations(
        &mut self,
        entity_index: u32,
        iterations: u32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(
            world.set_body_solver_iterations(entity_index, iterations),
            entity_index,
        )
    }
}
