use super::super::{Engine, Physics2DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 2D — Body management ─────────────────────────────────────────

    /// Add a rigid body of `body_type` (0 fixed, 1 dynamic, 2 kinematic) for `slot`.
    ///
    /// `x` and `y` both given: that is the pose, and the node moves to it at the first step.
    /// Either missing: the body takes the pose of its node at the first step.
    ///
    /// A body on a live entity is always in the transform hierarchy. When the entity of `slot` is
    /// alive and has no transform node, a root node is created at the given pose (`0, 0` when
    /// missing) with rotation 0 and scale 1, for the three body kinds. The first history commit
    /// snaps it. A node that already exists is left unchanged. A refused call
    /// creates no node, and `physics_remove_rigid_body` does not remove it.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `InvalidBodyKind` when `body_type` is not 0, 1 or 2.
    /// `BodyAlreadyExists` when the slot already has a rigid body.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics_add_rigid_body(
        &mut self,
        slot: u32,
        x: Option<f32>,
        y: Option<f32>,
        body_type: u8,
        mass: f32,
        gravity_scale: f32,
        linear_damping: f32,
        angular_damping: f32,
        vx: f32,
        vy: f32,
        ccd_enabled: Option<u32>,
        extra_solver_iters: Option<usize>,
    ) -> Result<u32, Physics2DError> {
        let core = &mut self.core;
        self.physics2d.add_rigid_body(
            slot,
            x,
            y,
            body_type,
            mass,
            gravity_scale,
            linear_damping,
            angular_damping,
            vx,
            vy,
            ccd_enabled,
            extra_solver_iters,
            &mut core.transform_system,
            &core.entity_manager,
        )
    }

    /// Lock or unlock rotation for the body in `slot`.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `BodyNotFound` when the slot has no rigid body.
    pub fn physics_set_fixed_rotation(
        &mut self,
        slot: u32,
        fixed: bool,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.lock_body_rotation(slot, fixed)
    }

    /// Whether the body in `slot` sleeps. Reads only: no body wakes.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `BodyNotFound` when the slot has no rigid body.
    pub fn physics_is_body_sleeping(&self, slot: u32) -> Result<bool, Physics2DError> {
        self.physics2d.is_body_sleeping(slot)
    }

    /// Remove the rigid body of `slot`.
    ///
    /// `BodyNotFound` when the slot has no rigid body.
    pub fn physics_remove_rigid_body(&mut self, slot: u32) -> Result<(), Physics2DError> {
        self.physics2d.remove_rigid_body(slot)
    }
}
