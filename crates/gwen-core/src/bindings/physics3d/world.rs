use super::super::{Engine, Physics3DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — World lifecycle ─────────────────────────────────────────

    /// Create the 3D physics world with gravity `(gx, gy, gz)` in metres per second squared.
    ///
    /// An export that needs the world refuses with `WorldNotInitialized`
    /// (`PHYSICS3D:NOT_INITIALIZED`) until this has run. `_max_entities` is not used.
    /// Cannot fail: PhysicsWorld3D::new stores the three gravity floats and builds empty rapier sets; the max_entities argument is unused.
    pub fn physics3d_init(&mut self, gx: f32, gy: f32, gz: f32, _max_entities: u32) {
        self.physics3d.init(gx, gy, gz);
    }

    /// Advance the 3D simulation by `delta` seconds.
    ///
    /// Each dynamic body then writes its translation and rotation into an existing
    /// 3D node. A root is refreshed from that local pose. A child keeps its parent.
    ///
    /// # Errors
    /// `WorldNotInitialized` (`PHYSICS3D:NOT_INITIALIZED`) when `physics3d_init` has not run.
    /// `InvalidStepDelta` (`PHYSICS3D:INVALID_STEP_DELTA`) when `delta` is not finite or is
    /// outside `0..=1`.
    /// The world is not stepped.
    pub fn physics3d_step(&mut self, delta: f32) -> Result<(), Physics3DError> {
        let core = &mut self.core;
        self.physics3d
            .step(delta, &mut core.transform3d_system, &core.entity_manager)
    }

    /// Drains disabled-slot records as interleaved `[slot, code, ...]` pairs.
    ///
    /// Codes are `0` non-finite, `1` out-of-bounds, `2` velocity.
    /// An empty list returns `Vec::new`. No world returns an empty list.
    /// Cannot fail: returns a Vec and has no Result; the world replaces the buffer with mem::replace and does not index it.
    pub fn physics3d_take_disabled_slots(&mut self) -> Vec<u32> {
        let Ok(world) = self.world3d_mut() else {
            return Vec::new();
        };
        world.take_disabled_slots()
    }

    /// Sets the linear-speed cap in metres per second.
    ///
    /// Returns `1` when `value` is finite and greater than zero.
    /// Returns `0` and keeps the previous cap when the value is refused,
    /// or when `physics3d_init` has not run.
    /// Cannot fail: returns 0 or 1 and has no Result; the world compares the float and does not index.
    pub fn physics3d_set_max_linear_velocity(&mut self, value: f32) -> u32 {
        let Ok(world) = self.world3d_mut() else {
            return 0;
        };
        u32::from(world.set_max_linear_velocity(value))
    }

    /// Register a new 3D rigid body for the given entity index.
    ///
    /// Returns `Ok(true)` once the body is registered.
    ///
    /// A body on a live entity with no 3D node gets a root node at `(x, y, z)`,
    /// identity rotation and scale 1, after the body is registered. An existing
    /// 3D node is kept. A refused call creates no node. Removing the body does
    /// not remove the node.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `InvalidBodyKind` when `kind` is not 0, 1 or 2.
    /// `BodyAlreadyExists` (`PHYSICS3D:BODY_ALREADY_EXISTS`) when the slot already has a body; the
    /// first body is kept.
    ///
    /// # Arguments
    /// * `entity_index`    — ECS entity slot index.
    /// * `x`, `y`, `z`    — Initial world-space position.
    /// * `kind`            — `0` = Fixed, `1` = Dynamic, `2` = KinematicPositionBased.
    /// * `mass`            — Body mass in kg (dynamic bodies only).
    /// * `linear_damping`  — Linear velocity damping coefficient.
    /// * `angular_damping` — Angular velocity damping coefficient.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_body(
        &mut self,
        entity_index: u32,
        x: f32,
        y: f32,
        z: f32,
        kind: u8,
        mass: f32,
        linear_damping: f32,
        angular_damping: f32,
    ) -> Result<bool, Physics3DError> {
        let core = &mut self.core;
        self.physics3d.add_body(
            entity_index,
            x,
            y,
            z,
            kind,
            mass,
            linear_damping,
            angular_damping,
            &mut core.transform3d_system,
            &core.entity_manager,
        )
    }
}
