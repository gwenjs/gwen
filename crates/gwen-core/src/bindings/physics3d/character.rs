use super::super::{Engine, Physics3DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — Character Controller (RFC-09D) ──────────────────────────

    /// Registers a kinematic character controller for the body at `entity_index`.
    ///
    /// # Arguments
    /// * `entity_index`              — ECS entity slot index.
    /// * `step_height`               — Max step-up height in metres (`0.0` disables).
    /// * `slope_limit`               — Max climbable slope in **degrees**.
    /// * `skin_width`                — Surface separation offset in metres.
    /// * `snap_to_ground`            — Ground-snap distance in metres (`0.0` disables).
    /// * `slide_on_steep_slopes`     — Slide rather than stop on steep surfaces.
    /// * `apply_impulses_to_dynamic` — Push dynamic bodies on contact.
    ///
    /// # Returns
    /// The compact controller slot. A second call for an entity that already has a controller
    /// replaces its configuration and returns the same slot.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the entity has no body.
    /// `CharacterControllerLimitReached` (`PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED`) when all
    /// slots are taken. The check runs before any insert, so a refusal leaves the pool as it was.
    /// `InvalidCollider` when `skin_width` is NaN or negative, which rapier asserts on.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics3d_add_character_controller(
        &mut self,
        entity_index: u32,
        step_height: f32,
        slope_limit: f32,
        skin_width: f32,
        snap_to_ground: f32,
        slide_on_steep_slopes: bool,
        apply_impulses_to_dynamic: bool,
    ) -> Result<u32, Physics3DError> {
        let world = self.world3d_mut()?;
        world.add_character_controller(
            entity_index,
            step_height,
            slope_limit,
            skin_width,
            snap_to_ground,
            slide_on_steep_slopes,
            apply_impulses_to_dynamic,
        )
    }

    /// Drive a character controller for one frame.
    /// Results are written to the CC SAB buffer; read via [`physics3d_get_cc_sab_ptr`].
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `CharacterControllerNotFound` (`PHYSICS3D:CHARACTER_CONTROLLER_NOT_FOUND`) when the entity
    /// has no controller.
    /// `BodyNotFound` when the controller's body was removed.
    pub fn physics3d_character_controller_move(
        &mut self,
        entity_index: u32,
        vx: f32,
        vy: f32,
        vz: f32,
        dt: f32,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.character_controller_move(entity_index, vx, vy, vz, dt)
    }

    /// Returns the WASM linear-memory pointer to the CC state buffer.
    ///
    /// Layout per slot (stride = 5 f32):
    /// `[grounded, normal_x, normal_y, normal_z, ground_entity_bits]`
    ///
    /// Slot index is returned by [`physics3d_add_character_controller`].
    /// Cannot fail: returns the address of the fixed cc_state array without reading it.
    pub fn physics3d_get_cc_sab_ptr(&self) -> u32 {
        if let Some(world) = self.physics3d.world.as_ref() {
            world.cc_state_ptr() as u32
        } else {
            0
        }
    }

    /// Says whether the moves of the controller of `entity_index` list the bodies they meet, at
    /// [`physics3d_get_character_meets_ptr`]. Off for a new controller.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `CharacterControllerNotFound` (`PHYSICS3D:CHARACTER_CONTROLLER_NOT_FOUND`) when the entity
    /// has no controller.
    pub fn physics3d_character_listen(
        &mut self,
        entity_index: u32,
        on: bool,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.character_listen(entity_index, on)
    }

    /// Returns the WASM linear-memory pointer to the list of the last listening move of any
    /// controller, `0` without a world.
    ///
    /// Layout in 32-bit words: the count, then 16 entries of 7:
    /// `[slot, collider_id, own_collider_id, normal_x, normal_y, normal_z, touched]`, the normal
    /// (f32) toward the hero. `touched` is 1 for a body that the move is stopped by, stands on, or
    /// starts against; 0 for one near at its end.
    /// Cannot fail: returns the address of a fixed list without reading it.
    pub fn physics3d_get_character_meets_ptr(&self) -> u32 {
        let world = self.physics3d.world.as_ref();
        world.map_or(0, |world| world.character_meets_ptr() as u32)
    }

    /// Returns the maximum number of concurrent character controllers.
    /// Cannot fail: returns the constant MAX_CC_ENTITIES.
    pub fn physics3d_get_max_cc_entities(&self) -> u32 {
        crate::physics3d::world::max_cc_entities()
    }

    /// Removes the character controller registered for `entity_index`.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `CharacterControllerNotFound` (`PHYSICS3D:CHARACTER_CONTROLLER_NOT_FOUND`) when the entity
    /// has no controller.
    pub fn physics3d_remove_character_controller(
        &mut self,
        entity_index: u32,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.remove_character_controller(entity_index)
    }
}
