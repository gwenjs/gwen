use super::super::{Engine, Physics3DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — Getters (read-only) ─────────────────────────────────────

    /// Return the sensor state for a 3D collider as a packed `u64`.
    ///
    /// Bit layout: `bits 0–31 = contact_count (u32)`, `bit 32 = is_active (bool)`.
    /// Returns `0` if no state has been recorded for a registered body.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `sensor_id`    — Stable collider ID used when the sensor was created.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` (`PHYSICS3D:BODY_NOT_FOUND`) when the slot has no body.
    pub fn physics3d_get_sensor_state(
        &self,
        entity_index: u32,
        sensor_id: u32,
    ) -> Result<u64, Physics3DError> {
        let world = self.world3d()?;
        if !world.has_body(entity_index) {
            return Err(Physics3DError::BodyNotFound { slot: entity_index });
        }
        Ok(world.get_sensor_state(entity_index, sensor_id))
    }

    /// Manually override the sensor state for a 3D collider.
    ///
    /// Normally sensor state is derived automatically from collision events
    /// during [`physics3d_step`]. Use this to reset or pre-populate state from
    /// the JavaScript side.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `sensor_id`    — Stable collider ID.
    /// * `is_active`    — Whether the sensor is currently overlapping.
    /// * `count`        — Number of concurrent overlapping contacts.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `BodyNotFound` when the slot has no body.
    pub fn physics3d_update_sensor_state(
        &mut self,
        entity_index: u32,
        sensor_id: u32,
        is_active: bool,
        count: u32,
    ) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        if !world.has_body(entity_index) {
            return Err(Physics3DError::BodyNotFound { slot: entity_index });
        }
        world.update_sensor_state(entity_index, sensor_id, is_active, count);
        Ok(())
    }

    /// Select the physics quality preset for the 3D simulation.
    ///
    /// | Preset | `u8` | Solver iters | Stabilization iters | CCD substeps |
    /// |--------|:----:|:------------:|:-------------------:|:------------:|
    /// | Low    | 0    | 2            | 1                   | 1            |
    /// | Medium | 1    | 4            | 2                   | 1            |
    /// | High   | 2    | 8            | 3                   | 2            |
    /// | Esport | 3    | 10           | 4                   | 4            |
    ///
    /// Any unrecognised value maps to `Medium`.
    ///
    /// # Arguments
    /// * `preset` — Quality level discriminant (0–3).
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    pub fn physics3d_set_quality(&mut self, preset: u8) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_quality(preset);
        Ok(())
    }

    /// Enable or disable collision event coalescing for the 3D world.
    ///
    /// When enabled, duplicate `(entity_a, entity_b)` pairs generated within a
    /// single step are deduplicated before writing to the ring buffer. This
    /// reduces event volume at the cost of losing intermediate state transitions.
    ///
    /// # Arguments
    /// * `enabled` — `true` to enable coalescing, `false` to disable.
    ///
    /// # Errors
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    pub fn physics3d_set_event_coalescing(&mut self, enabled: bool) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.set_event_coalescing(enabled);
        Ok(())
    }

    /// Return a raw pointer to the 3D collision event ring buffer.
    ///
    /// The buffer lives in WASM linear memory and remains valid for the
    /// lifetime of the module. JavaScript should wrap the result in a typed
    /// array view of length `physics3d_get_collision_event_count() * EVENT_STRIDE_3D`.
    ///
    /// Returns `0` if the world is not initialised.
    /// Cannot fail: returns the event buffer address, or 0 when the world is absent.
    pub fn physics3d_get_collision_events_ptr(&self) -> usize {
        if let Some(ref world) = self.physics3d.world {
            world.get_collision_events_ptr()
        } else {
            0
        }
    }

    // ─── Physics 3D — Events ─────────────────────────────────────────────────

    /// Return the number of 3D collision events written since the last step.
    ///
    /// Returns `0` if the world is not initialised.
    /// Cannot fail: returns the event buffer length, or 0 when the world is absent.
    pub fn physics3d_get_collision_event_count(&self) -> u32 {
        if let Some(ref world) = self.physics3d.world {
            world.get_collision_event_count()
        } else {
            0
        }
    }

    /// Return the number of 3D collision events a full buffer refused since the last call,
    /// then set it back to 0. A step keeps the count.
    ///
    /// Returns `0` if the world is not initialised.
    /// Cannot fail: returns the refused event count, or 0 when the world is absent.
    pub fn physics3d_take_dropped_events(&mut self) -> u32 {
        if let Some(ref mut world) = self.physics3d.world {
            world.take_dropped_events()
        } else {
            0
        }
    }

    /// Clear all pending 3D collision events.
    ///
    /// Call after JavaScript has finished reading the event buffer. The next
    /// [`physics3d_step`] call also implicitly clears the buffer.
    ///
    /// # Errors
    /// `WorldNotInitialized` (`PHYSICS3D:NOT_INITIALIZED`) when `physics3d_init` has not run.
    pub fn physics3d_consume_events(&mut self) -> Result<(), Physics3DError> {
        let world = self.world3d_mut()?;
        world.consume_events();
        Ok(())
    }
}
