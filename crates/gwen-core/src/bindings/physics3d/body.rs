use super::super::{Engine, Physics3DError};
use super::{body_found, check_body_kind};
use crate::transform3d::Vec3;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — Body management ─────────────────────────────────────────

    /// Remove the 3D rigid body registered for the given entity index.
    ///
    /// Returns `Ok(true)` once the body is removed.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_remove_body(&mut self, entity_index: u32) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(world.remove_body(entity_index), entity_index)
    }

    /// Return `Ok(true)` if a 3D body is registered for the given entity index.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    pub fn physics3d_has_body(&self, entity_index: u32) -> Result<bool, Physics3DError> {
        let world = self.world3d()?;
        Ok(world.has_body(entity_index))
    }

    /// Return the full body state as a flat `Float32Array` of 13 elements.
    ///
    /// Layout: `[px, py, pz, qx, qy, qz, qw, vx, vy, vz, ax, ay, az]`
    ///
    /// Returns an empty array if the entity has no body.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    pub fn physics3d_get_body_state(&self, entity_index: u32) -> Result<Vec<f32>, Physics3DError> {
        let world = self.world3d()?;
        Ok(world.get_body_state(entity_index))
    }

    /// Overwrite all state fields of an existing 3D body in one call.
    ///
    /// Returns `Ok(true)` once the state is written.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` when the slot has no body.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index.
    /// * `px/py/pz`        — New world-space position.
    /// * `qx/qy/qz/qw`    — New orientation (unit quaternion).
    /// * `vx/vy/vz`        — New linear velocity.
    /// * `ax/ay/az`        — New angular velocity.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_set_body_state(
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
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(
            world.set_body_state(
                entity_index,
                px,
                py,
                pz,
                qx,
                qy,
                qz,
                qw,
                vx,
                vy,
                vz,
                ax,
                ay,
                az,
            ),
            entity_index,
        )
    }

    /// Put a 3D body at a world position, and the node of the entity there too, under a parent
    /// as well. Rotation and velocities are kept. The next history commit does not interpolate
    /// that node or its subtree. A parent with no finite inverse keeps the local pose.
    /// `drop_face` drops the turn a hero waits for: a game teleport does, a placement does not.
    ///
    /// Returns `Ok(true)` once the body is moved.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` when the slot has no body.
    pub fn physics3d_teleport_body(
        &mut self,
        entity_index: u32,
        x: f32,
        y: f32,
        z: f32,
        drop_face: bool,
    ) -> Result<bool, Physics3DError> {
        let core = &mut self.core;
        let moved = self.physics3d.teleport_body(
            (entity_index, drop_face),
            Vec3::new(x, y, z),
            &mut core.transform3d_system,
            &core.entity_manager,
        )?;
        body_found(moved, entity_index)
    }

    /// Return the linear velocity of a 3D body as `[vx, vy, vz]`.
    ///
    /// Returns an empty array if the entity has no body.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    pub fn physics3d_get_linear_velocity(
        &self,
        entity_index: u32,
    ) -> Result<Vec<f32>, Physics3DError> {
        let world = self.world3d()?;
        Ok(world.get_linear_velocity(entity_index))
    }

    /// Set the linear velocity of a 3D body.
    ///
    /// `keep` names the axes that keep the value the body has now (bit 0 = x,
    /// 1 = y, 2 = z): their argument is ignored. `0` writes the three axes.
    ///
    /// Returns `Ok(true)` once the velocity is set.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` when the slot has no body.
    pub fn physics3d_set_linear_velocity(
        &mut self,
        entity_index: u32,
        vx: f32,
        vy: f32,
        vz: f32,
        keep: u32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(
            world.set_linear_velocity_keeping(entity_index, [vx, vy, vz], keep),
            entity_index,
        )
    }

    /// Return the angular velocity of a 3D body as `[ax, ay, az]` (rad/s).
    ///
    /// Returns an empty array if the entity has no body.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    pub fn physics3d_get_angular_velocity(
        &self,
        entity_index: u32,
    ) -> Result<Vec<f32>, Physics3DError> {
        let world = self.world3d()?;
        Ok(world.get_angular_velocity(entity_index))
    }

    /// Set the angular velocity of a 3D body.
    ///
    /// `keep` names the axes that keep the value the body has now (bit 0 = x,
    /// 1 = y, 2 = z): their argument is ignored. `0` writes the three axes.
    ///
    /// Returns `Ok(true)` once the velocity is set.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` when the slot has no body.
    pub fn physics3d_set_angular_velocity(
        &mut self,
        entity_index: u32,
        ax: f32,
        ay: f32,
        az: f32,
        keep: u32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(
            world.set_angular_velocity_keeping(entity_index, [ax, ay, az], keep),
            entity_index,
        )
    }

    /// Apply a world-space linear impulse to a 3D body.
    ///
    /// Wakes the body if sleeping. Returns `Ok(true)` once applied.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` when the slot has no body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `ix/iy/iz`     — Impulse vector (N·s).
    pub fn physics3d_apply_impulse(
        &mut self,
        entity_index: u32,
        ix: f32,
        iy: f32,
        iz: f32,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        body_found(world.apply_impulse(entity_index, ix, iy, iz), entity_index)
    }

    /// Return the body kind discriminant for a 3D body.
    ///
    /// Returns `0` = Fixed, `1` = Dynamic, `2` = KinematicPositionBased.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    /// `InvalidBodyKind` when Rapier reports a body type this API never creates.
    pub fn physics3d_get_body_kind(&self, entity_index: u32) -> Result<u8, Physics3DError> {
        let world = self.world3d()?;
        if !world.has_body(entity_index) {
            return Err(Physics3DError::BodyNotFound { slot: entity_index });
        }
        match world.get_body_kind(entity_index) {
            kind @ 0..=2 => Ok(kind),
            kind => Err(Physics3DError::InvalidBodyKind { kind }),
        }
    }

    /// Change the body kind of an existing 3D body at runtime.
    ///
    /// Returns `Ok(true)` once the kind is changed.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `InvalidBodyKind` when `kind` is not 0, 1 or 2; the body keeps its kind.
    /// `BodyNotFound` when the slot has no body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `kind`         — `0` = Fixed, `1` = Dynamic, `2` = KinematicPositionBased.
    pub fn physics3d_set_body_kind(
        &mut self,
        entity_index: u32,
        kind: u8,
    ) -> Result<bool, Physics3DError> {
        let world = self.world3d_mut()?;
        check_body_kind(kind)?;
        body_found(world.set_body_kind(entity_index, kind), entity_index)
    }
}
