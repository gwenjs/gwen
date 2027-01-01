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
mod build;
mod ccd;
mod character;
mod character_meets;
mod character_push;
mod collider_setters;
mod collider_shape;
mod colliders;
mod fits;
mod hit;
mod joints;
mod mass;
mod points;
mod queries;
mod step;
mod tilemap_seam;

pub(crate) use character_meets::PairMeet;
use tilemap_seam::ChunkBoxes;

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

/// The collection ends with the collector: the places a merge freed are then closed, once.
impl Drop for EventCollector<'_> {
    fn drop(&mut self) {
        let buf = self.buf.get_mut().unwrap_or_else(PoisonError::into_inner);
        buf.close_merged();
    }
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
    /// The boxes of the loaded chunks, by place.
    chunk_boxes: ChunkBoxes,
    quality_preset: QualityPreset,
    /// Read when a body is added. See [`Self::set_global_ccd_enabled`].
    global_ccd_enabled: bool,
    /// Dynamic bodies with no CCD option, added while the value was on: each step sets their CCD.
    default_ccd: FxHashSet<RigidBodyHandle>,
    /// Dynamic bodies with their own CCD `true`.
    own_ccd: FxHashSet<RigidBodyHandle>,
    /// The boxes the fast bodies of `own_ccd` can reach in the step. Sized when a body is added.
    own_reach: Vec<Aabb>,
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
    /// Slots whose enabled body a dormant entity froze. A wake enables only these.
    dormant_slots: FxHashSet<u32>,
    /// A collider changed shape: the next step drops every contact point before it computes them.
    stale_contacts: bool,
}

struct OneWayHooks<'a> {
    set: &'a FxHashSet<ColliderHandle>,
    /// The held side of a platform, in the frame of its collider.
    up: Vector,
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
            chunk_boxes: ChunkBoxes::default(),
            quality_preset: QualityPreset::Medium,
            global_ccd_enabled: false,
            default_ccd: FxHashSet::default(),
            own_ccd: FxHashSet::default(),
            own_reach: Vec::new(),
            one_way_colliders: FxHashSet::default(),
            collision_events: CollisionEventBuffer::new(),
            pose_scratch: Vec::new(),
            max_linear_velocity: DEFAULT_MAX_LINEAR_VELOCITY * length_unit,
            length_unit,
            disabled_slots: Vec::with_capacity(DISABLED_SLOT_CAPACITY),
            dormant_slots: FxHashSet::default(),
            stale_contacts: false,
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

    /// Stores `(x, y)`, in world units per second squared, when both are finite.
    ///
    /// A new value wakes each dynamic body that sleeps; the same value wakes nothing. A disabled
    /// body, a dormant one too, stays as it is. Returns `false` and keeps the old value otherwise.
    pub fn set_gravity(&mut self, x: f32, y: f32) -> bool {
        if !x.is_finite() || !y.is_finite() {
            return false;
        }
        let gravity = Vector::new(x, y);
        if gravity == self.gravity {
            return true;
        }
        self.gravity = gravity;
        // Listed first: a wake borrows the set. Waking one body wakes its island.
        let sleepers: Vec<RigidBodyHandle> = self
            .rigid_body_set
            .iter()
            .filter(|(_, body)| body.is_dynamic() && body.is_enabled() && body.is_sleeping())
            .map(|(handle, _)| handle)
            .collect();
        for handle in sleepers {
            self.island_manager
                .wake_up(&mut self.rigid_body_set, handle, true);
        }
        true
    }

    /// Merges the contact events of a step, per pair of colliders: the first one stays, and the
    /// last one when it is of the other kind. Off until called; it applies from the next step.
    pub fn set_event_coalescing(&mut self, on: bool) {
        self.collision_events.merge.set_on(on);
    }

    /// Whether an event was merged since the last call.
    pub fn take_events_merged(&mut self) -> bool {
        self.collision_events.merge.take_merged()
    }

    pub fn collision_events_ptr(&self) -> *const StaticCollisionEvent {
        self.collision_events.as_ptr()
    }

    pub fn collision_event_count(&self) -> u32 {
        self.collision_events.len() as u32
    }

    /// The events the full buffer refused since the last call, then back to zero.
    pub(crate) fn take_dropped_events(&mut self) -> u32 {
        self.collision_events.take_dropped()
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
mod world_tests;

#[cfg(test)]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
mod event_merge_tests;

#[cfg(test)]
mod multi_engine_collision_tests;

#[cfg(test)]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
mod fixed_rotation_tests;

#[cfg(test)]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
mod ccd_tests;

#[cfg(test)]
mod mass_tests;
