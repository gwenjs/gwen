use super::super::{Engine, Physics2DError, PhysicsWorld};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 2D — Events & state ──────────────────────────────────────────

    /// Set the next kinematic position (with angle) of a 2D body.
    ///
    /// # Parameters
    /// * `slot` — Entity index.
    /// * `x`, `y` — Target world-space position in world units.
    /// * `angle` — Target orientation in radians (`0.0` = no rotation, body is upright).
    ///
    /// # Returns
    /// `Ok(1)` when the body was found and updated.
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `BodyNotFound` when the slot has no rigid body.
    pub fn physics_set_kinematic_position(
        &mut self,
        slot: u32,
        x: f32,
        y: f32,
        angle: f32,
    ) -> Result<u32, Physics2DError> {
        self.physics2d
            .set_kinematic_position(slot, x, y, angle)
            .map(|()| 1)
    }

    /// Moves the body and its node to `(x, y)` at once (a history snap); rotation and velocity
    /// are kept. Refused with `WorldNotInitialized` (`PHYSICS2D:NOT_INITIALIZED`), `InvalidPosition`
    /// (`PHYSICS2D:INVALID_POSITION`), `BodyNotFound` (`PHYSICS2D:BODY_NOT_FOUND`), in that order.
    pub fn physics_teleport_body(
        &mut self,
        slot: u32,
        x: f32,
        y: f32,
    ) -> Result<(), Physics2DError> {
        let core = &mut self.core;
        self.physics2d
            .teleport_body(slot, x, y, &mut core.transform_system, &core.entity_manager)
    }

    /// Integrate N kinematic body positions in one WASM call.
    ///
    /// Each body `i` is moved by `(vx[i], vy[i]) * dt`.
    /// Preserves the current rotation angle of each body.
    ///
    /// A slot with no body, and a body that is fixed or dynamic, is skipped and
    /// left untouched.
    ///
    /// # Returns
    /// Number of kinematic bodies aimed.
    ///
    /// # Errors
    /// Returns [`Physics2DError::WorldNotInitialized`] when `physics_init` has
    /// not run, before any length check. Returns
    /// [`Physics2DError::BufferLengthMismatch`] when `vx` or `vy` differs in
    /// length from `slots`. `vx` is checked first. Nothing moves on either error.
    pub fn physics_bulk_step_kinematics(
        &mut self,
        slots: &[u32],
        vx: &[f32],
        vy: &[f32],
        dt: f32,
    ) -> Result<u32, Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.bulk_step_kinematics(slots, vx, vy, dt)
    }

    /// No-op stub — sensor contact state is tracked entirely in the JavaScript plugin layer
    /// via the `sensorContacts` Map. This function is exported for WASM ABI compatibility
    /// but is never called by the plugin.
    /// Cannot fail: the body ignores its arguments.
    pub fn physics_update_sensor_state(&mut self, _slot: u32, _collider_id: u32, _active: u32) {}

    /// Set the linear damping of the body in `slot`.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `BodyNotFound` when the slot has no rigid body.
    pub fn physics_set_linear_damping(
        &mut self,
        slot: u32,
        damping: f32,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        if !world.contains_body(slot) {
            return Err(Physics2DError::BodyNotFound { slot });
        }
        world.set_linear_damping(slot, damping);
        Ok(())
    }

    /// Entities whose collider touches the circle at `(x, y)` of `radius`, kept by the
    /// `filter` groups. A query is in no group: `membership` is not read.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `InvalidQuery` when `x`, `y` or `radius` is not finite, is past the world extent, or
    /// `radius` is negative.
    pub fn physics_query_radius(
        &self,
        x: f32,
        y: f32,
        radius: f32,
        membership: u32,
        filter: u32,
    ) -> Result<Vec<u32>, Physics2DError> {
        let Some(world) = self.physics2d.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        PhysicsWorld::reject_query_radius(x, y, radius)?;
        Ok(world.query_radius(x, y, radius, membership, filter))
    }

    /// Entities whose collider touches the box at `(x, y)` of half extents `hw`, `hh`, kept by
    /// the `filter` groups. A query is in no group: `membership` is not read.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `InvalidQuery` when `x`, `y`, `hw` or `hh` is not finite, is past the world extent, or a
    /// half extent is negative.
    pub fn physics_query_rect(
        &self,
        x: f32,
        y: f32,
        hw: f32,
        hh: f32,
        membership: u32,
        filter: u32,
    ) -> Result<Vec<u32>, Physics2DError> {
        let Some(world) = self.physics2d.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        PhysicsWorld::reject_query_rect(x, y, hw, hh)?;
        Ok(world.query_rect(x, y, hw, hh, membership, filter))
    }

    /// Entities whose collider holds the point `(x, y)`, kept by the `filter`
    /// groups. A query is in no group: `membership` is not read.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `InvalidQuery` when `x` or `y` is not finite or is past the world extent.
    pub fn physics_point_query(
        &self,
        x: f32,
        y: f32,
        membership: u32,
        filter: u32,
    ) -> Result<Vec<u32>, Physics2DError> {
        let Some(world) = self.physics2d.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        PhysicsWorld::reject_point_query(x, y)?;
        Ok(world.point_query(x, y, membership, filter))
    }

    /// Returns `[0, 0, refused, merged]` and resets both. `refused` is the number of events the
    /// full collision event buffer refused since the last call. Rust ranks no event, so it is in
    /// the non-critical slot. `merged` is `1` when an event was merged since the last call.
    /// Cannot fail: four zeros when the world is absent.
    pub fn physics_consume_event_metrics(&mut self) -> Vec<u32> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return vec![0, 0, 0, 0];
        };
        let merged = u32::from(world.take_events_merged());
        vec![0, 0, world.take_dropped_events(), merged]
    }

    /// Pointer to the collision event buffer. A null pointer when `physics_init` has not run.
    /// Cannot fail: returns the event buffer pointer, or null when the world is absent.
    pub fn physics_get_collision_events_ptr(&self) -> *const u8 {
        if let Some(world) = self.physics2d.world.as_ref() {
            world.collision_events_ptr() as *const u8
        } else {
            std::ptr::null()
        }
    }

    /// Number of events in the collision event buffer. `0` when `physics_init` has not run.
    /// Cannot fail: returns the event buffer length, or 0 when the world is absent.
    pub fn physics_get_collision_event_count(&self) -> u32 {
        if let Some(world) = self.physics2d.world.as_ref() {
            world.collision_event_count()
        } else {
            0
        }
    }
}
