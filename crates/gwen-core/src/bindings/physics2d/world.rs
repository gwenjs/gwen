use super::super::{Engine, Physics2DError, QualityPreset};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 2D — World lifecycle ─────────────────────────────────────────

    /// Creates the 2D world, replacing any previous one.
    ///
    /// `length_unit` is the number of world units in one metre; `None` means 1.
    /// Density and the speed cap follow it, and no position or velocity is converted.
    ///
    /// `InvalidLengthUnit` when `length_unit` is not finite or is not greater than 0.
    /// The previous world is kept in that case. Its wire code is `PHYSICS2D:INVALID_LENGTH_UNIT`.
    pub fn physics_init(
        &mut self,
        grav_x: f32,
        grav_y: f32,
        _max_entities: u32,
        length_unit: Option<f32>,
    ) -> Result<(), Physics2DError> {
        self.physics2d.init(grav_x, grav_y, length_unit)
    }

    /// Steps by `delta` seconds: pending bodies take their start pose, then bodies write their node.
    pub fn physics_step(&mut self, delta: f32) -> Result<(), Physics2DError> {
        let core = &mut self.core;
        self.physics2d
            .step(delta, &mut core.transform_system, &core.entity_manager)
    }

    /// Dev check for a node written under its body: on (`1`) or off (`0`, default). A body that
    /// has stepped is checked from its second step after the switch; a pending one from its first.
    /// Cannot fail: stores a flag on the engine and reads no world.
    pub fn physics_set_transform_checks(&mut self, enabled: u32) {
        self.physics2d.set_transform_checks(enabled);
    }

    /// Drains the slots whose node was written under their body, as the checks of
    /// `physics_set_transform_checks` record them.
    /// Cannot fail: drains the engine's conflict list; empty is Vec::new.
    pub fn physics_take_transform_conflicts(&mut self) -> Vec<u32> {
        self.physics2d.take_transform_conflicts()
    }

    /// Drains disabled-slot records as interleaved `[slot, code, ...]` pairs.
    ///
    /// Codes are `0` non-finite, `1` out-of-bounds, `2` velocity.
    /// An empty list returns `Vec::new`. No world returns an empty list.
    /// Cannot fail: drains [slot, code] pairs recorded by guard_dynamic_bodies via physics_take_disabled_slots; an empty drain returns Vec::new from take_disabled_slots.
    pub fn physics_take_disabled_slots(&mut self) -> Vec<u32> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Vec::new();
        };
        world.take_disabled_slots()
    }

    /// Sets the linear-speed cap in world units per second.
    ///
    /// Returns `1` when `value` is finite and greater than zero.
    /// Returns `0` and keeps the previous cap when the value is refused,
    /// or when `physics_init` has not run.
    /// Cannot fail: returns 0 or 1 from physics_set_max_linear_velocity; a refused value keeps the previous cap in set_max_linear_velocity.
    pub fn physics_set_max_linear_velocity(&mut self, value: f32) -> u32 {
        let Some(world) = self.physics2d.world.as_mut() else {
            return 0;
        };
        u32::from(world.set_max_linear_velocity(value))
    }

    /// Sets the gravity of the world, in world units per second squared.
    ///
    /// Returns `1` when both axes are finite; a new value wakes the sleeping bodies.
    /// Returns `0` and keeps the previous value when one is refused,
    /// or when `physics_init` has not run.
    /// Cannot fail: returns 0 or 1 from physics_set_gravity; a refused value keeps the previous gravity in set_gravity.
    pub fn physics_set_gravity(&mut self, x: f32, y: f32) -> u32 {
        let Some(world) = self.physics2d.world.as_mut() else {
            return 0;
        };
        u32::from(world.set_gravity(x, y))
    }

    /// Set the quality preset of the world (`preset` as `QualityPreset::from_u8`).
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    pub fn physics_set_quality(&mut self, preset: u8) -> Result<(), Physics2DError> {
        if let Some(ref mut world) = self.physics2d.world {
            world.set_quality_preset(QualityPreset::from_u8(preset));
            Ok(())
        } else {
            Err(Physics2DError::WorldNotInitialized)
        }
    }

    /// Merge of the contact events of a step: on (any value but `0`) or off. On, per pair of
    /// colliders and per step, the first event stays, and the last one when it is of the other
    /// kind. It applies from the next step. See `PhysicsWorld::set_event_coalescing`.
    /// Cannot fail: sets a flag of the world; no world does nothing.
    pub fn physics_set_event_coalescing(&mut self, enabled: u32) {
        if let Some(world) = self.physics2d.world.as_mut() {
            world.set_event_coalescing(enabled != 0);
        }
    }

    /// CCD of the bodies created after this call with no option of their own: on (any value
    /// but `0`) or off. See `PhysicsWorld::set_global_ccd_enabled`.
    /// Cannot fail: sets a flag of the world; no world does nothing.
    pub fn physics_set_global_ccd_enabled(&mut self, enabled: u32) {
        if let Some(world) = self.physics2d.world.as_mut() {
            world.set_global_ccd_enabled(enabled != 0);
        }
    }
}
