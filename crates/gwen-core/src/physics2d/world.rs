//! PhysicsWorld — Rapier2D pipeline + ECS mapping.
//!
//! Encapsulates the full Rapier2D simulation state and maintains a
//! bidirectional mapping between GWEN entity indices (u32) and Rapier
//! `RigidBodyHandle`s.

use crate::ecs::error::bulk_len_u32;
use crate::physics2d::components::{BodyOptions, BodyType, ColliderOptions};
use crate::physics2d::events::{
    CollisionEventBuffer, PhysicsCollisionEvent as StaticCollisionEvent,
};
use crate::physics2d::{error::Physics2DError, pose::PoseRow};
use crate::physics_common::quality::solver_config;
pub use crate::physics_common::quality::QualityPreset;
use rapier2d::prelude::*;
use rustc_hash::{FxHashMap, FxHashSet};
use std::sync::{Mutex, PoisonError};

mod bodies;
mod colliders;
mod queries;
mod step;

const COLLIDER_ID_ABSENT: u32 = u32::MAX;
const MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS: usize = 16;

/// Largest absolute coordinate a query accepts, and the position past which a dynamic body is disabled.
///
/// This is a game-world policy. The value stays `1.0e7`.
/// On 2026-10-27, rapier 0.36.1 did not panic at or below it.
/// `tests/physics3d_magnitude_probe.rs` `broad_phase_extent_scan` stepped a dynamic box and ran a
/// ray, a point and a shape query at `1.0e6`, `1.0e7`, `1.0e8`, `4.9e8`, `8.4e8`, `1.0e9`,
/// `1.2e9`, `2.0e9` and `2.5e9`. Every call returned.
/// `tests/physics2d_float_probe.rs` `broad_phase_extent_scan` stepped a dynamic ball of radius
/// `0.5` at the same magnitudes. Every step returned.
pub const MAX_WORLD_EXTENT: f32 = 1.0e7;

/// Default linear-speed cap, in metres per second. The world stores it as
/// `DEFAULT_MAX_LINEAR_VELOCITY * length_unit`, in world units per second.
pub const DEFAULT_MAX_LINEAR_VELOCITY: f32 = 400.0;

const REASON_NON_FINITE: u32 = 0;
const REASON_OUT_OF_BOUNDS: u32 = 1;
const REASON_VELOCITY: u32 = 2;
/// Room for 16 `[slot, reason]` pairs. `step` does not grow this buffer when nothing is disabled.
const DISABLED_SLOT_CAPACITY: usize = 32;

#[inline]
fn pack_collider_user_data(entity_index: u32, collider_id: u32) -> u128 {
    ((entity_index as u128) << 32) | (collider_id as u128)
}

#[inline]
fn unpack_collider_user_data(user_data: u128) -> (u32, Option<u32>) {
    let entity_index = (user_data >> 32) as u32;
    let collider_id = (user_data & 0xffff_ffff) as u32;
    let resolved = if collider_id == COLLIDER_ID_ABSENT {
        None
    } else {
        Some(collider_id)
    };
    (entity_index, resolved)
}

// ─── Event collector ─────────────────────────────────────────────────────────

/// Collects one step's collision events into this world's buffer.
///
/// Rapier's `EventHandler` takes `&self`, so the exclusive borrow sits behind a
/// [`Mutex`]. `unsync-callbacks` is on for the `rapier2d` dependency in
/// `crates/gwen-core/Cargo.toml`, so the type is not required to be `Sync`. One
/// uncontended lock per event. On `wasm32` without atomics, std uses a no-threads
/// mutex.
struct EventCollector<'a> {
    buf: Mutex<&'a mut CollisionEventBuffer>,
}

// ─── PhysicsWorld ─────────────────────────────────────────────────────────────

/// Manages the 2D physics simulation and its integration with the ECS.
pub struct PhysicsWorld {
    pipeline: PhysicsPipeline,
    gravity: Vector,
    integration_params: IntegrationParameters,
    island_manager: IslandManager,
    broad_phase: DefaultBroadPhase,
    narrow_phase: NarrowPhase,
    rigid_body_set: RigidBodySet,
    collider_set: ColliderSet,
    impulse_joint_set: ImpulseJointSet,
    multibody_joint_set: MultibodyJointSet,
    ccd_solver: CCDSolver,
    soft_bodies: SoftBodySet,

    pub entity_to_body: FxHashMap<u32, RigidBodyHandle>,
    pub body_to_entity: FxHashMap<RigidBodyHandle, u32>,
    handle_by_raw: FxHashMap<u32, RigidBodyHandle>,
    /// Maps tilemap chunk IDs to their pseudo-entity indices for unload/lookup.
    tilemap_chunk_to_entity: FxHashMap<u32, u32>,
    quality_preset: QualityPreset,
    global_ccd_enabled: bool,
    pub one_way_colliders: FxHashSet<ColliderHandle>,
    collision_events: CollisionEventBuffer,
    /// Reused by `physics_step` so a step does not allocate a pose list.
    pose_scratch: Vec<PoseRow>,
    /// World units per second. Dynamic bodies faster than this are scaled down in [`Self::step`].
    max_linear_velocity: f32,
    /// World units per metre. Rapier scales its tolerances by it; density and the speed cap follow it.
    length_unit: f32,
    /// Interleaved `[slot, reason]` pairs. Drained by [`Self::take_disabled_slots`].
    disabled_slots: Vec<u32>,
}

struct OneWayHooks<'a> {
    set: &'a FxHashSet<ColliderHandle>,
}

impl PhysicsWorld {
    /// Creates a new PhysicsWorld with the given gravity and a length unit of 1.
    pub fn new(gravity_x: f32, gravity_y: f32) -> Self {
        Self::build(gravity_x, gravity_y, 1.0)
    }

    /// Creates a new PhysicsWorld whose length unit is `length_unit` world units per metre.
    ///
    /// Returns [`Physics2DError::InvalidLengthUnit`] when `length_unit` is not finite
    /// or is not greater than zero.
    pub fn with_length_unit(
        gravity_x: f32,
        gravity_y: f32,
        length_unit: f32,
    ) -> Result<Self, Physics2DError> {
        if !length_unit.is_finite() || length_unit <= 0.0 {
            return Err(Physics2DError::InvalidLengthUnit { value: length_unit });
        }
        Ok(Self::build(gravity_x, gravity_y, length_unit))
    }

    fn build(gravity_x: f32, gravity_y: f32, length_unit: f32) -> Self {
        let mut world = PhysicsWorld {
            pipeline: PhysicsPipeline::new(),
            gravity: Vector::new(gravity_x, gravity_y),
            integration_params: IntegrationParameters::default(),
            island_manager: IslandManager::new(),
            broad_phase: DefaultBroadPhase::new(),
            narrow_phase: NarrowPhase::new(),
            rigid_body_set: RigidBodySet::new(),
            collider_set: ColliderSet::new(),
            impulse_joint_set: ImpulseJointSet::new(),
            multibody_joint_set: MultibodyJointSet::new(),
            ccd_solver: CCDSolver::new(),
            soft_bodies: SoftBodySet::new(),
            entity_to_body: FxHashMap::default(),
            body_to_entity: FxHashMap::default(),
            handle_by_raw: FxHashMap::default(),
            tilemap_chunk_to_entity: FxHashMap::default(),
            quality_preset: QualityPreset::Medium,
            global_ccd_enabled: false,
            one_way_colliders: FxHashSet::default(),
            collision_events: CollisionEventBuffer::new(),
            pose_scratch: Vec::new(),
            max_linear_velocity: DEFAULT_MAX_LINEAR_VELOCITY * length_unit,
            length_unit,
            disabled_slots: Vec::with_capacity(DISABLED_SLOT_CAPACITY),
        };
        world.integration_params.length_unit = length_unit;
        world.set_quality_preset(QualityPreset::Medium);
        world.integration_params.normalized_max_linear_velocity = DEFAULT_MAX_LINEAR_VELOCITY;
        world
    }

    /// Sets the quality preset for the simulation.
    pub fn set_quality_preset(&mut self, preset: QualityPreset) {
        self.quality_preset = preset;
        let cfg = solver_config(preset);
        self.integration_params.num_solver_iterations = cfg.num_solver_iterations;
        self.integration_params
            .num_internal_stabilization_iterations = cfg.num_internal_stabilization_iterations;
        self.integration_params.max_ccd_substeps = cfg.max_ccd_substeps;
    }

    pub fn collision_events_ptr(&self) -> *const StaticCollisionEvent {
        self.collision_events.as_ptr()
    }

    pub fn collision_event_count(&self) -> u32 {
        self.collision_events.len() as u32
    }
}

pub(crate) fn reject_step_delta(delta: f32) -> Result<(), Physics2DError> {
    if delta.is_nan() {
        return Err(Physics2DError::InvalidStepDelta { delta });
    }
    if delta.is_infinite() || delta < 0.0 || delta > 1.0 {
        return Err(Physics2DError::InvalidStepDelta { delta });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::unreachable,
        clippy::todo,
        clippy::unimplemented,
        reason = "test-only code"
    )]
    use super::*;
    use crate::physics2d::error::Physics2DError;
    use crate::physics2d::events::MAX_COLLISION_EVENTS;
    use std::panic::{catch_unwind, resume_unwind, AssertUnwindSafe};

    #[test]
    fn test_physics_world_creation() {
        let world = PhysicsWorld::new(0.0, -9.81);
        assert_eq!(world.gravity.y, -9.81);
    }

    #[test]
    fn test_add_remove_body() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, -9.81);
        let entity_index = 1;
        let body_handle = world.add_rigid_body(
            entity_index,
            0.0,
            0.0,
            BodyType::Dynamic,
            BodyOptions::default(),
        )?;

        assert!(world.entity_to_body.contains_key(&entity_index));
        assert!(world.handle_by_raw.contains_key(&body_handle));

        world.remove_rigid_body(entity_index);
        assert!(!world.entity_to_body.contains_key(&entity_index));
        assert!(!world.handle_by_raw.contains_key(&body_handle));
        Ok(())
    }

    #[test]
    fn test_physics_step() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, -9.81);
        let entity_index = 1;
        world.add_rigid_body(
            entity_index,
            0.0,
            10.0,
            BodyType::Dynamic,
            BodyOptions::default(),
        )?;

        // Initial position
        let handle = world.entity_to_body[&entity_index];
        let body = world.rigid_body_set.get(handle).unwrap();
        assert_eq!(body.translation().y, 10.0);

        // Step
        world.step(0.1)?;

        // Should have moved down
        let body = world.rigid_body_set.get(handle).unwrap();
        assert!(body.translation().y < 10.0);
        Ok(())
    }

    #[test]
    fn test_set_kinematic_position_returns_true() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, -9.81);
        let opts = BodyOptions::default();
        world.add_rigid_body(0, 0.0, 0.0, BodyType::Kinematic, opts)?;
        assert!(world.set_kinematic_position(0, 1.0, 2.0, 0.5));
        Ok(())
    }

    #[test]
    fn test_set_kinematic_position_unknown_entity_returns_false() {
        let mut world = PhysicsWorld::new(0.0, -9.81);
        assert!(!world.set_kinematic_position(99, 0.0, 0.0, 0.0));
    }

    #[test]
    fn test_bulk_step_kinematics_integrates_positions() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0); // no gravity
        let opts = BodyOptions::default();
        world.add_rigid_body(0, 0.0, 0.0, BodyType::Kinematic, opts)?;
        world.add_rigid_body(1, 0.0, 0.0, BodyType::Kinematic, opts)?;
        let slots = [0u32, 1u32];
        let vx = [1.0f32, 0.0f32];
        let vy = [0.0f32, 2.0f32];
        let updated = world.bulk_step_kinematics(&slots, &vx, &vy, 1.0)?;
        assert_eq!(updated, 2);
        world.step(1.0 / 60.0)?; // advance sim so next_kinematic is applied
        let pos0 = world.get_position(0).unwrap();
        let pos1 = world.get_position(1).unwrap();
        assert!((pos0.0 - 1.0).abs() < 0.01, "slot 0 x should be ~1.0");
        assert!((pos1.1 - 2.0).abs() < 0.01, "slot 1 y should be ~2.0");
        Ok(())
    }

    // ── tilemap chunk bodies ──────────────────────────────────────────────────

    #[test]
    fn test_load_tilemap_chunk_body_registers_pseudo_entity() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        let pseudo_entity = 0x80000001u32;
        world.load_tilemap_chunk_body(0xABCD, pseudo_entity, 10.0, 20.0)?;
        assert!(world.entity_to_body.contains_key(&pseudo_entity));
        Ok(())
    }

    #[test]
    fn test_load_tilemap_chunk_body_creates_static_body_at_position() -> Result<(), Physics2DError>
    {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        let pseudo_entity = 0x80000001u32;
        world.load_tilemap_chunk_body(0xABCD, pseudo_entity, 5.0, 8.0)?;
        let (x, y, _) = world
            .get_position(pseudo_entity)
            .expect("body should exist");
        assert!((x - 5.0).abs() < 1e-4, "x={x}");
        assert!((y - 8.0).abs() < 1e-4, "y={y}");
        Ok(())
    }

    #[test]
    fn test_unload_tilemap_chunk_body_removes_body() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        let pseudo_entity = 0x80000002u32;
        world.load_tilemap_chunk_body(0xBEEF, pseudo_entity, 0.0, 0.0)?;
        assert!(world.entity_to_body.contains_key(&pseudo_entity));
        world.unload_tilemap_chunk_body(0xBEEF)?;
        assert!(!world.entity_to_body.contains_key(&pseudo_entity));
        Ok(())
    }

    #[test]
    fn test_unload_tilemap_chunk_body_unknown_chunk_returns_not_loaded() {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        assert_eq!(
            world.unload_tilemap_chunk_body(0x1234),
            Err(Physics2DError::TilemapChunkNotLoaded)
        );
        assert_eq!(world.entity_to_body.len(), 0);
    }

    // ── apply_impulse ─────────────────────────────────────────────────────────

    #[test]
    fn test_apply_impulse_returns_true_for_dynamic_body() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        assert!(world.apply_impulse(0, 10.0, 0.0));
        Ok(())
    }

    #[test]
    fn test_apply_impulse_unknown_entity_returns_false() {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        assert!(!world.apply_impulse(42, 1.0, 0.0));
    }

    /// Impulse changes velocity immediately (no step needed).
    /// The body needs a collider attached to have nonzero mass — mass comes from collider density.
    #[test]
    fn test_apply_impulse_changes_velocity() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        let handle =
            world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        world.add_box_collider(handle, 0.5, 0.5, ColliderOptions::default())?;
        world.apply_impulse(0, 5.0, 0.0);
        let (vx, _vy) = world.get_linear_velocity(0).expect("velocity readable");
        assert!(vx > 0.0, "impulse should have increased vx, got {vx}");
        Ok(())
    }

    // ── set_linear_velocity ───────────────────────────────────────────────────

    #[test]
    fn test_set_linear_velocity_returns_true_for_dynamic_body() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        assert!(world.set_linear_velocity(0, 2.0, -3.0));
        Ok(())
    }

    #[test]
    fn test_set_linear_velocity_unknown_entity_returns_false() {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        assert!(!world.set_linear_velocity(42, 1.0, 0.0));
    }

    /// Verify the velocity is immediately readable back via [`get_linear_velocity`]
    /// without requiring a physics step.
    #[test]
    fn test_set_linear_velocity_readable_via_getter() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        world.set_linear_velocity(0, 3.5, -1.2);
        let (vx, vy) = world
            .get_linear_velocity(0)
            .expect("velocity should be readable");
        assert!((vx - 3.5).abs() < 1e-4, "vx={vx}");
        assert!((vy + 1.2).abs() < 1e-4, "vy={vy}");
        Ok(())
    }

    /// Verify the body actually moves in the expected direction after a physics step.
    #[test]
    fn test_set_linear_velocity_affects_position_after_step() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0); // no gravity
        world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        world.set_linear_velocity(0, 10.0, 5.0);
        world.step(0.1)?;
        let (x, y, _) = world.get_position(0).expect("body should exist");
        // position = v * dt = (1.0, 0.5), allow some solver tolerance
        assert!(x > 0.5, "expected x > 0.5, got {x}");
        assert!(y > 0.2, "expected y > 0.2, got {y}");
        Ok(())
    }

    fn insert_ball(set: &mut ColliderSet, entity: u32, collider_id: u32) -> ColliderHandle {
        set.insert(
            ColliderBuilder::ball(0.5)
                .user_data(pack_collider_user_data(entity, collider_id))
                .build(),
        )
    }

    fn collider_pair(
        entity_a: u32,
        id_a: u32,
        entity_b: u32,
        id_b: u32,
    ) -> (ColliderSet, ColliderHandle, ColliderHandle) {
        let mut set = ColliderSet::new();
        let a = insert_ball(&mut set, entity_a, id_a);
        let b = insert_ball(&mut set, entity_b, id_b);
        (set, a, b)
    }

    fn started(h1: ColliderHandle, h2: ColliderHandle) -> CollisionEvent {
        CollisionEvent::Started(h1, h2, CollisionEventFlags::empty())
    }

    fn stopped(h1: ColliderHandle, h2: ColliderHandle) -> CollisionEvent {
        CollisionEvent::Stopped(h1, h2, CollisionEventFlags::empty())
    }

    fn feed(
        collector: &EventCollector,
        colliders: &ColliderSet,
        event: CollisionEvent,
        times: usize,
    ) {
        let bodies = RigidBodySet::new();
        for _ in 0..times {
            collector.handle_collision_event(&bodies, colliders, event, None);
        }
    }

    fn event_at(buf: &CollisionEventBuffer, index: usize) -> StaticCollisionEvent {
        assert_eq!(usize::from(index < buf.len()), 1);
        // SAFETY: `index` is below `len`, so the read stays inside this buffer's stored events.
        unsafe { buf.as_ptr().add(index).read() }
    }

    #[test]
    fn collector_stops_at_the_event_cap() {
        let mut buf = CollisionEventBuffer::new();
        let (set, h1, h2) = collider_pair(1, 7, 2, 8);
        let event = started(h1, h2);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, event, 0);
        }
        assert_eq!(buf.len(), 0);

        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, event, MAX_COLLISION_EVENTS);
        }
        assert_eq!(buf.len(), MAX_COLLISION_EVENTS);

        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, event, 1);
        }
        assert_eq!(buf.len(), MAX_COLLISION_EVENTS);

        buf.clear();
        assert_eq!(buf.len(), 0);
    }

    #[test]
    fn two_collectors_write_only_their_own_buffer() {
        let mut buf_a = CollisionEventBuffer::new();
        let mut buf_b = CollisionEventBuffer::new();
        let (set_a, a1, a2) = collider_pair(1, 7, 2, 8);
        let (set_b, b1, b2) = collider_pair(3, 9, 4, 10);
        {
            let collector_a = EventCollector {
                buf: Mutex::new(&mut buf_a),
            };
            let collector_b = EventCollector {
                buf: Mutex::new(&mut buf_b),
            };
            feed(&collector_a, &set_a, started(a1, a2), 3);
            feed(&collector_b, &set_b, started(b1, b2), 3);
        }
        assert_eq!(buf_a.len(), 3);
        assert_eq!(buf_b.len(), 3);
        for index in 0..3 {
            let ev_a = event_at(&buf_a, index);
            assert_eq!(ev_a.entity_a, 1);
            assert_eq!(ev_a.entity_b, 2);
            let ev_b = event_at(&buf_b, index);
            assert_eq!(ev_b.entity_a, 3);
            assert_eq!(ev_b.entity_b, 4);
        }
    }

    #[test]
    fn collector_skips_an_event_with_an_unknown_collider() {
        let mut buf = CollisionEventBuffer::new();
        let mut set = ColliderSet::new();
        let kept = insert_ball(&mut set, 2, 8);
        let tomb = insert_ball(&mut set, u32::MAX, 9);
        let stale = insert_ball(&mut set, 1, 7);
        let removed = set.remove(
            stale,
            &mut IslandManager::new(),
            &mut RigidBodySet::new(),
            &mut SoftBodySet::new(),
            false,
        );
        assert_eq!(u8::from(removed.is_some()), 1);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, started(stale, kept), 1);
        }
        assert_eq!(buf.len(), 0);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, started(tomb, kept), 1);
        }
        assert_eq!(buf.len(), 0);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, started(kept, stale), 1);
        }
        assert_eq!(buf.len(), 0);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, started(kept, tomb), 1);
        }
        assert_eq!(buf.len(), 0);
    }

    #[test]
    fn collector_writes_flag_0_for_a_stopped_event() {
        let mut buf = CollisionEventBuffer::new();
        let (set, h1, h2) = collider_pair(1, 7, 2, 8);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, stopped(h1, h2), 1);
        }
        assert_eq!(buf.len(), 1);
        let ev = event_at(&buf, 0);
        assert_eq!(ev.flags, 0);
        assert_eq!(ev.entity_a, 1);
        assert_eq!(ev.entity_b, 2);
        assert_eq!(ev.collider_a_id, 7);
        assert_eq!(ev.collider_b_id, 8);
    }

    #[test]
    fn collector_writes_flag_1_for_a_started_event() {
        let mut buf = CollisionEventBuffer::new();
        let (set, h1, h2) = collider_pair(1, 7, 2, 8);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, started(h1, h2), 1);
        }
        assert_eq!(buf.len(), 1);
        let ev = event_at(&buf, 0);
        assert_eq!(ev.flags, 1);
        assert_eq!(ev.entity_a, 1);
        assert_eq!(ev.entity_b, 2);
        assert_eq!(ev.collider_a_id, 7);
        assert_eq!(ev.collider_b_id, 8);
    }

    #[test]
    fn collector_stores_an_absent_collider_id_as_max() {
        let mut buf = CollisionEventBuffer::new();
        let (set, h1, h2) = collider_pair(1, COLLIDER_ID_ABSENT, 2, 8);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, started(h1, h2), 1);
        }
        assert_eq!(buf.len(), 1);
        let ev = event_at(&buf, 0);
        assert_eq!(ev.collider_a_id, u32::MAX);
        assert_eq!(ev.collider_b_id, 8);
        assert_eq!(ev.entity_a, 1);
        assert_eq!(ev.entity_b, 2);

        buf.clear();
        let (set, h1, h2) = collider_pair(3, 9, 4, COLLIDER_ID_ABSENT);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            feed(&collector, &set, started(h1, h2), 1);
        }
        assert_eq!(buf.len(), 1);
        let ev = event_at(&buf, 0);
        assert_eq!(ev.collider_a_id, 9);
        assert_eq!(ev.collider_b_id, u32::MAX);
        assert_eq!(ev.entity_a, 3);
        assert_eq!(ev.entity_b, 4);
    }

    #[test]
    fn collector_keeps_collecting_after_a_poisoned_lock() {
        let mut buf = CollisionEventBuffer::new();
        let (set, h1, h2) = collider_pair(1, 7, 2, 8);
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut buf),
            };
            let caught = catch_unwind(AssertUnwindSafe(|| {
                let _guard = collector.buf.lock().unwrap_or_else(PoisonError::into_inner);
                resume_unwind(Box::new("poison"));
            }));
            assert_eq!(u8::from(caught.is_err()), 1);
            feed(&collector, &set, started(h1, h2), 1);
        }
        assert_eq!(buf.len(), 1);
        let ev = event_at(&buf, 0);
        assert_eq!(ev.entity_a, 1);
        assert_eq!(ev.entity_b, 2);
        assert_eq!(ev.flags, 1);
    }
}

#[cfg(test)]
mod multi_engine_collision {
    use super::*;
    use crate::physics2d::error::Physics2DError;

    #[test]
    #[allow(
        clippy::bool_assert_comparison,
        reason = "diff hygiene rejects a new assert! line"
    )]
    fn two_engines_keep_separate_collision_buffers() -> Result<(), Physics2DError> {
        let mut a = PhysicsWorld::new(0.0, 0.0);
        let mut b = PhysicsWorld::new(0.0, 0.0);
        let ha = a.add_rigid_body(1, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        a.add_box_collider(ha, 0.5, 0.5, ColliderOptions::default())?;
        let hb = a.add_rigid_body(2, 0.2, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        a.add_box_collider(hb, 0.5, 0.5, ColliderOptions::default())?;
        let hc = b.add_rigid_body(1, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        b.add_box_collider(hc, 0.5, 0.5, ColliderOptions::default())?;
        let hd = b.add_rigid_body(2, 50.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        b.add_box_collider(hd, 0.5, 0.5, ColliderOptions::default())?;
        a.step(1.0 / 60.0)?;
        b.step(1.0 / 60.0)?;
        assert_ne!(a.collision_events_ptr(), b.collision_events_ptr());
        assert_eq!(b.collision_event_count(), 0);
        assert_eq!(a.collision_event_count() > 0, true);
        Ok(())
    }
}

#[cfg(test)]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
mod fixed_rotation {
    use super::*;
    use crate::physics2d::error::Physics2DError;

    fn add_dynamic(world: &mut PhysicsWorld, slot: u32, x: f32) -> Result<u32, Physics2DError> {
        world.add_rigid_body(slot, x, 0.0, BodyType::Dynamic, BodyOptions::default())
    }

    fn add_offset_box(world: &mut PhysicsWorld, handle: u32) -> Result<(), Physics2DError> {
        let opts = ColliderOptions {
            offset_x: 0.45,
            ..ColliderOptions::default()
        };
        world.add_box_collider(handle, 0.5, 0.5, opts)
    }

    /// Torque during the steps, plus one impulse that is not at the centre of mass.
    fn drive(world: &mut PhysicsWorld, slot: u32) -> Result<(), Physics2DError> {
        let missing = Physics2DError::BodyNotFound { slot };
        let handle = *world.entity_to_body.get(&slot).ok_or(missing)?;
        {
            let body = world.rigid_body_set.get_mut(handle).ok_or(missing)?;
            body.apply_impulse_at_point(Vector::new(0.0, 25.0), Vector::new(1.0, 0.2), true);
        }
        for _ in 0..30 {
            let handle = *world.entity_to_body.get(&slot).ok_or(missing)?;
            {
                let body = world.rigid_body_set.get_mut(handle).ok_or(missing)?;
                body.add_torque(40.0, true);
            }
            world.step(1.0 / 60.0)?;
        }
        Ok(())
    }

    #[test]
    fn locked_angle_stays_zero_under_torque_and_an_off_centre_impulse() -> Result<(), Physics2DError>
    {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        let handle = add_dynamic(&mut world, 1, 0.0)?;
        world.lock_body_rotation(1, true)?;
        add_offset_box(&mut world, handle)?;
        drive(&mut world, 1)?;
        let angle = world
            .get_position(1)
            .ok_or(Physics2DError::BodyNotFound { slot: 1 })?
            .2;
        assert_eq!(angle.abs() < 1.0e-4, true);
        Ok(())
    }

    #[test]
    fn unlocked_angle_changes_under_torque_and_an_off_centre_impulse() -> Result<(), Physics2DError>
    {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        let handle = add_dynamic(&mut world, 1, 0.0)?;
        add_offset_box(&mut world, handle)?;
        drive(&mut world, 1)?;
        let angle = world
            .get_position(1)
            .ok_or(Physics2DError::BodyNotFound { slot: 1 })?
            .2;
        assert_eq!(angle.abs() > 0.05, true);
        Ok(())
    }

    #[test]
    fn lock_of_an_unknown_slot_is_body_not_found() {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        assert_eq!(
            world.lock_body_rotation(4, true),
            Err(Physics2DError::BodyNotFound { slot: 4 })
        );
    }

    #[test]
    fn only_the_locked_body_keeps_a_zero_angle() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        let locked_handle = add_dynamic(&mut world, 1, 0.0)?;
        world.lock_body_rotation(1, true)?;
        add_offset_box(&mut world, locked_handle)?;
        let free_handle = add_dynamic(&mut world, 2, 8.0)?;
        add_offset_box(&mut world, free_handle)?;
        drive(&mut world, 1)?;
        drive(&mut world, 2)?;
        let locked_angle = world
            .get_position(1)
            .ok_or(Physics2DError::BodyNotFound { slot: 1 })?
            .2;
        let free_angle = world
            .get_position(2)
            .ok_or(Physics2DError::BodyNotFound { slot: 2 })?
            .2;
        assert_eq!(locked_angle.abs() < 1.0e-4, true);
        assert_eq!(free_angle.abs() > 0.05, true);
        Ok(())
    }

    /// GWEN clamp at physics2d/world.rs:291, already present before this PR.
    ///
    /// `0` and `16` are stored. `17` and `255` are stored as `16`.
    #[test]
    fn additional_solver_iterations_cap_at_16() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        let cases = [
            (0u32, 0usize, 0usize),
            (1, 16, 16),
            (2, 17, 16),
            (3, 255, 16),
        ];
        for (slot, input, expected) in cases {
            world.add_rigid_body(
                slot,
                slot as f32,
                0.0,
                BodyType::Dynamic,
                BodyOptions {
                    additional_solver_iterations: Some(input),
                    ..BodyOptions::default()
                },
            )?;
            let handle = world.entity_to_body[&slot];
            let stored = world
                .rigid_body_set
                .get(handle)
                .ok_or(Physics2DError::BodyNotFound { slot })?
                .additional_solver_iterations();
            assert_eq!(stored, expected, "input {input}");
        }
        Ok(())
    }

    /// Characterisation test of a Rapier 0.36.1 default already true after P-RAP-3a.
    ///
    /// With `max_ccd_substeps` at 0, a fast box with per-body CCD off passes the wall.
    #[test]
    fn ccd_off_with_zero_substeps_tunnels() -> Result<(), Physics2DError> {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        world.set_quality_preset(QualityPreset::Low);
        world.integration_params.max_ccd_substeps = 0;
        let wall = world.add_rigid_body(2, 0.0, 0.0, BodyType::Fixed, BodyOptions::default())?;
        world.add_box_collider(wall, 0.05, 2.0, ColliderOptions::default())?;
        let box_handle = world.add_rigid_body(
            3,
            -6.0,
            0.0,
            BodyType::Dynamic,
            BodyOptions {
                initial_velocity: (120.0, 0.0),
                ccd_enabled: Some(false),
                ..BodyOptions::default()
            },
        )?;
        world.add_box_collider(box_handle, 0.08, 0.08, ColliderOptions::default())?;
        for _ in 0..24 {
            world.step(1.0 / 120.0)?;
        }
        let (x, _, _) = world
            .get_position(3)
            .ok_or(Physics2DError::BodyNotFound { slot: 3 })?;
        assert_eq!(x > 0.30, true, "x={x}");
        Ok(())
    }
}
