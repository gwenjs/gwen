use super::super::{ColliderOptions, Engine, Physics2DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 2D — Collider management ──────────────────────────────────────

    /// Attach a box collider of half extents `hw`, `hh` to the body of `handle`.
    ///
    /// `is_sensor` and `one_way` are flags (`0` off). `collider_id` defaults to `u32::MAX` and
    /// the offsets to `0`. With no `density`, a solid has 1 and a sensor weighs nothing beside a
    /// shape that weighs.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `StaleBodyHandle` when `handle` is not a registered body.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics_add_box_collider(
        &mut self,
        handle: u32,
        hw: f32,
        hh: f32,
        restitution: f32,
        friction: f32,
        is_sensor: u32,
        density: Option<f32>,
        membership: u32,
        filter: u32,
        collider_id: Option<u32>,
        offset_x: Option<f32>,
        offset_y: Option<f32>,
        one_way: Option<u32>,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let opts = ColliderOptions {
            material: crate::physics2d::components::PhysicsMaterial {
                restitution,
                friction,
            },
            is_sensor: is_sensor != 0,
            density: density.unwrap_or(1.0),
            density_left_out: density.is_none(),
            groups: crate::physics2d::components::CollisionGroups { membership, filter },
            collider_id: collider_id.unwrap_or(u32::MAX),
            offset_x: offset_x.unwrap_or(0.0),
            offset_y: offset_y.unwrap_or(0.0),
            is_one_way: one_way.unwrap_or(0) != 0,
        };
        world.add_box_collider(handle, hw, hh, opts)
    }

    /// Attach a ball collider of `radius` to the body of `handle`.
    ///
    /// `is_sensor` is a flag (`0` off). `collider_id` defaults to `u32::MAX` and the offsets to `0`.
    /// `density` as for a box.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `StaleBodyHandle` when `handle` is not a registered body.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics_add_ball_collider(
        &mut self,
        handle: u32,
        radius: f32,
        restitution: f32,
        friction: f32,
        is_sensor: u32,
        density: Option<f32>,
        membership: u32,
        filter: u32,
        collider_id: Option<u32>,
        offset_x: Option<f32>,
        offset_y: Option<f32>,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let opts = ColliderOptions {
            material: crate::physics2d::components::PhysicsMaterial {
                restitution,
                friction,
            },
            is_sensor: is_sensor != 0,
            density: density.unwrap_or(1.0),
            density_left_out: density.is_none(),
            groups: crate::physics2d::components::CollisionGroups { membership, filter },
            collider_id: collider_id.unwrap_or(u32::MAX),
            offset_x: offset_x.unwrap_or(0.0),
            offset_y: offset_y.unwrap_or(0.0),
            is_one_way: false,
        };
        world.add_ball_collider(handle, radius, opts)
    }

    /// Attach a capsule along Y, of half shaft `half_height`. Other arguments as for a box.
    ///
    /// `WorldNotInitialized`, then `InvalidCollider` (a number not finite, a negative size or
    /// density, a size past `MAX_WORLD_EXTENT`), then `StaleBodyHandle`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics_add_capsule_collider(
        &mut self,
        handle: u32,
        radius: f32,
        half_height: f32,
        restitution: f32,
        friction: f32,
        is_sensor: u32,
        density: Option<f32>,
        membership: u32,
        filter: u32,
        collider_id: Option<u32>,
        offset_x: Option<f32>,
        offset_y: Option<f32>,
        one_way: Option<u32>,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        let opts = ColliderOptions {
            material: crate::physics2d::components::PhysicsMaterial {
                restitution,
                friction,
            },
            is_sensor: is_sensor != 0,
            density: density.unwrap_or(1.0),
            density_left_out: density.is_none(),
            groups: crate::physics2d::components::CollisionGroups { membership, filter },
            collider_id: collider_id.unwrap_or(u32::MAX),
            offset_x: offset_x.unwrap_or(0.0),
            offset_y: offset_y.unwrap_or(0.0),
            is_one_way: one_way.unwrap_or(0) != 0,
        };
        world.add_capsule_collider(handle, radius, half_height, opts)
    }

    /// Remove one collider with `collider_id` from the body of `slot`, one per call. The body stays.
    ///
    /// `WorldNotInitialized`, `BodyNotFound`, or `ColliderNotFound` (always for `u32::MAX`).
    pub fn physics_remove_collider(
        &mut self,
        slot: u32,
        collider_id: u32,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.remove_collider(slot, collider_id)
    }

    /// Set the collision groups of the first collider `collider_id` of the body of `slot`: the
    /// groups it is in (`membership`) and the groups it lists (`filter`).
    ///
    /// `WorldNotInitialized`, `BodyNotFound`, or `ColliderNotFound` (always for `u32::MAX`).
    pub fn physics_set_collider_groups(
        &mut self,
        slot: u32,
        collider_id: u32,
        membership: u32,
        filter: u32,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.set_collider_groups(slot, collider_id, membership, filter)
    }

    /// Set the friction and the restitution of the first collider `collider_id` of `slot`.
    ///
    /// `WorldNotInitialized`, then `InvalidCollider` (a coefficient not finite), then
    /// `BodyNotFound` or `ColliderNotFound`.
    pub fn physics_set_collider_material(
        &mut self,
        slot: u32,
        collider_id: u32,
        friction: f32,
        restitution: f32,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.set_collider_material(slot, collider_id, friction, restitution)
    }

    /// Disable or enable the first collider `collider_id` of the body of `slot`.
    ///
    /// `WorldNotInitialized`, `BodyNotFound`, or `ColliderNotFound`.
    pub fn physics_set_collider_enabled(
        &mut self,
        slot: u32,
        collider_id: u32,
        enabled: bool,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.set_collider_enabled(slot, collider_id, enabled)
    }

    /// Make the first collider `collider_id` of the body of `slot` a sensor, or solid again.
    ///
    /// `WorldNotInitialized`, `BodyNotFound`, or `ColliderNotFound`.
    pub fn physics_set_collider_sensor(
        &mut self,
        slot: u32,
        collider_id: u32,
        is_sensor: bool,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.set_collider_sensor(slot, collider_id, is_sensor)
    }

    /// Give the first collider `collider_id` of `slot` a new shape. `kind` `0` is a box of half
    /// width `a` and half height `b`, `1` a ball of radius `a` (`b` is not read), `2` a capsule of
    /// radius `a` and half height `b`.
    ///
    /// `WorldNotInitialized`, then `InvalidCollider` (another kind, or a size that is not finite,
    /// is negative or is past `MAX_WORLD_EXTENT`), then `BodyNotFound` or `ColliderNotFound`.
    pub fn physics_set_collider_shape(
        &mut self,
        slot: u32,
        collider_id: u32,
        kind: u32,
        a: f32,
        b: f32,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.set_collider_shape(slot, collider_id, kind, a, b)
    }

    // A miss leaves every cell as it was.
    /// Writes `[x, y, rotation]` into this engine's read scratch.
    /// `false` means no body. Errors with `PHYSICS2D:NOT_INITIALIZED` before `physics_init`.
    pub fn physics_read_position(&mut self, slot: u32) -> Result<bool, Physics2DError> {
        let core = &self.core;
        self.physics2d
            .read_position(slot, &core.transform_system, &core.entity_manager)
    }

    // Cell 2 keeps the previous rotation. A miss leaves every cell as it was.
    /// Writes `[vx, vy]` into the first two cells of this engine's read scratch.
    /// `false` means no body. Errors with `PHYSICS2D:NOT_INITIALIZED` before `physics_init`.
    pub fn physics_read_linear_velocity(&mut self, slot: u32) -> Result<bool, Physics2DError> {
        self.physics2d.read_linear_velocity(slot)
    }

    // A grown `ArrayBuffer` needs a new view. This address does not move.
    /// Pointer to this engine's three-`f32` read scratch. Stable for the engine's life.
    /// Cannot fail: returns the address of the scratch boxed in Engine::new, and reads no world.
    pub fn physics_get_read_scratch_ptr(&self) -> *const f32 {
        self.physics2d.read_scratch_ptr()
    }

    /// Whether no solid overlaps the first collider `collider_id` of `slot`, on or off, at the
    /// pose its body has now. A sensor, a one-way collider, the body of `slot`, what is off and
    /// what the groups leave out do not count, nor an overlap shallower than 0.01 metres. It
    /// sees the colliders of the last step: one added since is not seen.
    ///
    /// `WorldNotInitialized`, `BodyNotFound`, `ColliderNotFound`.
    pub fn physics_collider_fits(
        &self,
        slot: u32,
        collider_id: u32,
    ) -> Result<bool, Physics2DError> {
        let Some(world) = self.physics2d.world.as_ref() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.collider_fits(slot, collider_id)
    }

    /// Moves the first collider `collider_id` of `slot` to `(x, y)` from its body, in world
    /// units, from the next step. The mass is counted again.
    ///
    /// `WorldNotInitialized`, then `InvalidCollider` for a number that is not finite, then
    /// `BodyNotFound`, `ColliderNotFound`.
    pub fn physics_set_collider_offset(
        &mut self,
        slot: u32,
        collider_id: u32,
        x: f32,
        y: f32,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.set_collider_offset(slot, collider_id, x, y)
    }

    /// Set the linear velocity of a 2D dynamic rigid body.
    ///
    /// Immediately overwrites the body's velocity and wakes it if sleeping.
    /// Use this for **dynamic** bodies only. For kinematic bodies, use
    /// [`physics_set_kinematic_position`] or [`physics_bulk_step_kinematics`]
    /// instead — setting velocity on a kinematic body has no effect on its motion.
    ///
    /// # Parameters
    /// * `slot`     — Entity slot index (packed entity id stripped of generation bits).
    /// * `vx`, `vy` — New linear velocity in metres per second.
    ///
    /// # Returns
    /// `Ok(1)` when the body was found and updated.
    /// `WorldNotInitialized` when `physics_init` has not run.
    /// `BodyNotFound` when the slot has no rigid body.
    pub fn physics_set_linear_velocity(
        &mut self,
        slot: u32,
        vx: f32,
        vy: f32,
    ) -> Result<u32, Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        if world.set_linear_velocity(slot, vx, vy) {
            Ok(1)
        } else {
            Err(Physics2DError::BodyNotFound { slot })
        }
    }

    /// Apply a linear impulse to a 2D dynamic rigid body.
    ///
    /// Instantly changes the body's velocity by `impulse / mass` and wakes it
    /// if sleeping. Use this for **dynamic** bodies only (e.g. explosions,
    /// jumps, knockback). Has no effect on kinematic or static bodies.
    ///
    /// # Parameters
    /// * `slot`     — Entity slot index (packed entity id stripped of generation bits).
    /// * `ix`, `iy` — Impulse vector in newton-seconds (kg·m/s).
    pub fn physics_apply_impulse(
        &mut self,
        slot: u32,
        ix: f32,
        iy: f32,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        if world.apply_impulse(slot, ix, iy) {
            Ok(())
        } else {
            Err(Physics2DError::BodyNotFound { slot })
        }
    }

    /// Create a static rigid body for a tilemap chunk at world position `(x, y)`.
    ///
    /// Tilemap chunks use a `pseudo_entity` index derived from `chunk_id` so they
    /// coexist with real entity slots without overlap. Colliders are attached
    /// separately with [`physics_add_box_collider`] using the returned handle.
    ///
    /// # Parameters
    /// * `chunk_id`      — Unique chunk identifier (fnv1a32 of the chunk key).
    /// * `pseudo_entity` — `(chunk_id | 0x80000000)` — prevents overlap with real entities.
    /// * `x`, `y`        — World-space origin of the chunk in metres.
    ///
    /// # Returns
    /// Raw body handle — pass to `physics_add_box_collider` to attach colliders.
    /// A chunk id that is already loaded is refused and the first body stays.
    pub fn physics_load_tilemap_chunk_body(
        &mut self,
        chunk_id: u32,
        pseudo_entity: u32,
        x: f32,
        y: f32,
    ) -> Result<u32, Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.load_tilemap_chunk_body(chunk_id, pseudo_entity, x, y)
    }

    /// Remove the static rigid body for a tilemap chunk and all its colliders.
    ///
    /// Refuses a chunk that was not loaded, or a world that is not initialised.
    ///
    /// # Parameters
    /// * `chunk_id` — The same identifier passed to [`physics_load_tilemap_chunk_body`].
    pub fn physics_unload_tilemap_chunk_body(
        &mut self,
        chunk_id: u32,
    ) -> Result<(), Physics2DError> {
        let Some(world) = self.physics2d.world.as_mut() else {
            return Err(Physics2DError::WorldNotInitialized);
        };
        world.unload_tilemap_chunk_body(chunk_id)
    }

    /// ABI stub. Always `[0, 0]`: sensor contacts are tracked in the JavaScript plugin layer.
    /// Cannot fail: get_sensor_state returns the constant pair (0, false).
    pub fn physics_get_sensor_state(&self, slot: u32, collider_id: u32) -> Vec<u32> {
        if let Some(ref world) = self.physics2d.world {
            let (count, active) = world.get_sensor_state(slot, collider_id);
            return vec![count, if active { 1 } else { 0 }];
        }
        vec![0, 0]
    }
}
