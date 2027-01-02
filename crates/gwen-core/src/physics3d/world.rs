//! PhysicsWorld3D — Rapier3D world integration for GWEN v2.
//!
//! Provides the full body management pipeline: initialization, rigid body
//! CRUD, state read/write, impulse application, collider management, collision
//! event exposure, sensor state tracking, and quality preset control.
//!
//! The world tracks entity indices → Rapier `RigidBodyHandle` mappings so the
//! TypeScript layer can address bodies by stable entity index rather than by
//! opaque Rapier handles.
//!
//! # Body kind encoding
//! The `kind` parameter used throughout this module is a `u8` discriminant:
//! - `0` — Fixed (static, infinite mass)
//! - `1` — Dynamic (fully simulated)
//! - `2` — KinematicPositionBased (driven by explicit position writes)
//! - `255` — sentinel for "not found" in `get_body_kind`
//!
//! # Collision events
//! Events are collected during [`step`] and written into the zero-copy ring
//! buffer defined in [`crate::physics3d::events`]. JavaScript reads the buffer
//! directly via pointer, then calls [`consume_events`] to advance the read
//! head.
//!
//! # Sensor states
//! For each sensor collider the world tracks `(contact_count, is_active)`.
//! These are updated automatically from `CollisionEvent::Started /
//! Stopped` events during the step and can also be overridden manually via
//! [`update_sensor_state`].

use rustc_hash::{FxHashMap, FxHashSet};
use std::num::NonZeroUsize;
use std::sync::{Mutex, PoisonError};

use rapier3d::control::{CharacterAutostep, CharacterLength, KinematicCharacterController};
use rapier3d::dynamics::RigidBodyHandle;
use rapier3d::geometry::{ColliderHandle, Group, InteractionGroups};
use rapier3d::parry::query::{DefaultQueryDispatcher, PersistentQueryDispatcher, ShapeCastOptions};
use rapier3d::prelude::*;

use crate::ecs::error::bulk_len_u32;
use crate::physics3d::error::{
    BvhLoadReason, InvalidColliderReason, InvalidCompoundReason, InvalidJointReason,
    InvalidShapeReason, Physics3DError,
};
use crate::physics3d::events::{CollisionEventBuffer3D, PhysicsCollisionEvent3D};
use crate::physics_common::quality::{solver_config, QualityPreset, SolverConfig};

mod batch;
mod bodies;
mod build;
mod character;
mod character_cast;
mod character_climb;
mod character_comers;
mod character_exact;
mod character_face;
mod character_ground;
mod character_hull;
mod character_meets;
mod character_triangle;
mod collider_setters;
mod collider_shape;
mod colliders;
mod forces;
mod hit;
mod joints;
mod kinematic;
mod mass;
mod meshes;
mod queries;
mod shapes;
mod step;
mod validate;

use character::Character;
use character_exact as exact;
use character_meets::MeetList;
use character_triangle as triangle;
use collider_setters::active_collision_types;
use shapes::{bvh_builder, compound_part, convex_builder, heightfield_builder, trimesh_builder};
use validate::sort_disabled_pairs_by_slot;
use validate::translation_leaves_world;
use validate::{buffer_mismatch, linear_state_is_non_finite, reject_query_coordinate};
use validate::{check_bulk_len, check_cc_skin_width, check_collider_coefficient};
use validate::{check_collider_coordinate, check_collider_params};
use validate::{check_collider_size, check_joint_limits, check_joint_values, disable_recorded};
use validate::{linear_speed_exceeds, predicted_position_leaves_world, reject_query_direction};
use validate::{reject_query_max_dist, reject_step_delta, scale_linvel};

/// Maximum number of simultaneously active character controllers.
pub const MAX_CC_ENTITIES: usize = 32;

/// f32 fields per CC slot: [grounded, normal_x, normal_y, normal_z, ground_entity_bits].
pub const CC_STATE_STRIDE: usize = 5;

// Each world stores its own CC state. JS reads it through `physics3d_get_cc_sab_ptr`.

// ─── Constants ────────────────────────────────────────────────────────────────

/// Sentinel value stored in `user_data` when a collider has no explicit ID.
const COLLIDER_ID_ABSENT: u32 = u32::MAX;

/// Sentinel value written to `ground_entity_bits` when the contact is with a static
/// world collider that has no parent `RigidBody`.
pub const GROUND_ENTITY_STATIC: u32 = u32::MAX - 1;

// ─── Collider parameters ──────────────────────────────────────────────────────

/// Common configuration shared by every collider variant.
///
/// Groups the 9 parameters that appear in every `add_*_collider` method
/// to reduce repetition and avoid the `too_many_arguments` clippy lint.
#[derive(Debug, Clone, Copy)]
pub(crate) struct ColliderParams {
    /// Local X-axis offset from body origin (metres).
    pub offset_x: f32,
    /// Local Y-axis offset from body origin (metres).
    pub offset_y: f32,
    /// Local Z-axis offset from body origin (metres).
    pub offset_z: f32,
    /// If `true`, this collider generates events but exerts no physical force.
    pub is_sensor: bool,
    /// Surface friction coefficient (≥ 0).
    pub friction: f32,
    /// Bounciness in [0, 1].
    pub restitution: f32,
    /// Collision layer membership bitmask.
    pub layer_bits: u32,
    /// Collision filter mask bitmask.
    pub mask_bits: u32,
    /// Application-defined stable collider ID (used in events and as a map key).
    pub collider_id: u32,
}

// ─── user_data packing ────────────────────────────────────────────────────────

/// Pack `(entity_index, collider_id)` into a `u128` `user_data` field.
///
/// Layout (little-endian): bits 0–31 = `collider_id`, bits 32–63 = `entity_index`.
#[inline]
fn pack_user_data(entity_index: u32, collider_id: u32) -> u128 {
    ((entity_index as u128) << 32) | (collider_id as u128)
}

/// Unpack `user_data` into `(entity_index, Option<collider_id>)`.
///
/// Returns `None` for the collider ID component when the raw value equals
/// [`COLLIDER_ID_ABSENT`].
#[inline]
fn unpack_user_data(user_data: u128) -> (u32, Option<u32>) {
    let entity_index = (user_data >> 32) as u32;
    let collider_id_raw = (user_data & 0xffff_ffff) as u32;
    let collider_id = if collider_id_raw == COLLIDER_ID_ABSENT {
        None
    } else {
        Some(collider_id_raw)
    };
    (entity_index, collider_id)
}

// ─── Body kind helpers ────────────────────────────────────────────────────────

/// Convert a `u8` kind discriminant into a Rapier [`RigidBodyType`].
///
/// # Arguments
/// * `kind` — `0` = Fixed, `1` = Dynamic, `2` = KinematicPositionBased.
///   Any other value falls back to `Dynamic`.
#[inline]
fn kind_to_body_type(kind: u8) -> RigidBodyType {
    match kind {
        0 => RigidBodyType::Fixed,
        2 => RigidBodyType::KinematicPositionBased,
        _ => RigidBodyType::Dynamic,
    }
}

/// Convert a Rapier [`RigidBodyType`] into the `u8` kind discriminant.
///
/// Returns `255` for any unrecognised variant (acts as a "not found" sentinel).
#[inline]
fn body_type_to_kind(bt: RigidBodyType) -> u8 {
    match bt {
        RigidBodyType::Fixed => 0,
        RigidBodyType::Dynamic => 1,
        RigidBodyType::KinematicPositionBased => 2,
        _ => 255,
    }
}

// ─── Event collector ──────────────────────────────────────────────────────────

/// Collects one step's collision events into this world's buffer.
///
/// Rapier's `EventHandler` takes `&self`, so the exclusive borrow sits behind a
/// [`Mutex`]. `unsync-callbacks` is on for the `rapier3d` dependency in
/// `crates/gwen-core/Cargo.toml`, so the type is not required to be `Sync`. One
/// uncontended lock per event. On `wasm32` without atomics, std uses a no-threads
/// mutex.
///
/// Sensor state updates happen in a post-step pass inside [`PhysicsWorld3D::step`].
struct EventCollector3D<'a> {
    buf: Mutex<&'a mut CollisionEventBuffer3D>,
}

/// The collection ends with the collector: the places a merge freed are then closed, once.
impl Drop for EventCollector3D<'_> {
    fn drop(&mut self) {
        let buf = self.buf.get_mut().unwrap_or_else(PoisonError::into_inner);
        buf.close_merged();
    }
}

// ─── World ────────────────────────────────────────────────────────────────────

/// Manages a Rapier3D simulation world, including a mapping from ECS entity
/// indices to Rapier rigid body handles.
///
/// # Thread safety
/// This struct is `!Send + !Sync` (Rapier sets are not `Send` in WASM).
/// It must only be accessed from the single WASM thread.
pub struct PhysicsWorld3D {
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
    /// Mapping from ECS entity index → Rapier handle.
    entity_handles: FxHashMap<u32, RigidBodyHandle>,
    /// Mapping from `(entity_index, collider_id)` → [`ColliderHandle`].
    ///
    /// Populated by every `add_*_collider` call so that [`remove_collider`]
    /// can look up the handle without a linear scan of the collider set.
    collider_handles: FxHashMap<(u32, u32), ColliderHandle>,
    /// Per-sensor tracking: `(entity_index, sensor_id)` → `(contact_count, is_active)`.
    sensor_states: FxHashMap<(u32, u32), (u32, bool)>,
    /// Current quality preset (cached to allow re-applying after init).
    quality_preset: QualityPreset,
    /// Monotonically increasing counter used to assign stable integer IDs to joints.
    next_joint_id: u32,
    /// Mapping from stable joint ID (u32) to Rapier ImpulseJointHandle.
    joint_handles: FxHashMap<u32, ImpulseJointHandle>,
    /// Mapping from ECS entity index → its [`Character`].
    ///
    /// Populated by [`add_character_controller`] and cleared by
    /// [`remove_character_controller`]. One controller per entity is supported;
    /// inserting a second controller for the same entity replaces the first.
    cc_controllers: FxHashMap<u32, Character>,
    /// Compact slot index for each CC entity (entity_index → 0..MAX_CC_ENTITIES).
    cc_slot_indices: FxHashMap<u32, u32>,
    /// Counter for assigning compact CC slot indices.
    next_cc_slot: u32,
    /// Recycled CC slot indices freed by [`remove_character_controller`].
    ///
    /// Slots are pushed here on removal and popped before allocating a fresh
    /// slot, keeping usage below [`MAX_CC_ENTITIES`] even through many
    /// add/remove cycles.
    cc_free_slots: Vec<u32>,
    /// Reverse map: `RigidBodyHandle → entity_index` for O(1) ground-entity
    /// look-up in [`character_controller_move`].
    ///
    /// Kept in sync with [`entity_handles`] by [`add_body`] and [`remove_body`].
    handle_to_entity: FxHashMap<RigidBodyHandle, u32>,
    collision_events: CollisionEventBuffer3D,
    cc_state: [f32; MAX_CC_ENTITIES * CC_STATE_STRIDE],
    /// What the last listening move of a controller met.
    character_meets: MeetList,
    /// Stays empty: the bodies a character on a kinematic ground shows to Rapier.
    no_bodies: RigidBodySet,
    /// Linear-speed cap in metres per second. A faster dynamic body is scaled, not disabled.
    max_linear_velocity: f32,
    /// Interleaved `[slot, reason]` pairs recorded by [`Self::guard_dynamic_bodies`].
    disabled_slots: Vec<u32>,
    /// Slots whose enabled body a dormant entity froze. A wake enables only these.
    dormant_slots: FxHashSet<u32>,
    /// Bodies given a force or a torque since the last step of a delta above zero, each once.
    /// That step clears them.
    forced_bodies: FxHashSet<RigidBodyHandle>,
    /// Slots built without a pose: the body takes its node pose before its first step.
    pending_poses: FxHashSet<u32>,
    /// Dynamic poses filled by [`Self::take_filled_dynamic_poses`] and restored after the step.
    dynamic_pose_scratch: Vec<(u32, [f32; 7])>,
    /// A collider changed shape: the next step drops every contact point before it computes them.
    stale_contacts: bool,
}

// ─── Shape type constants for the compound batch buffer ─────────────────────
const COMPOUND_SHAPE_BOX: u32 = 0;
const COMPOUND_SHAPE_SPHERE: u32 = 1;
const COMPOUND_SHAPE_CAPSULE: u32 = 2;

// ─── Collider input validation (E4) ──────────────────────────────────────────

/// Largest absolute value accepted for a collider coordinate, offset, height, scale or size.
///
/// The bound is `1e9`. `f32` has a 24-bit mantissa: the gap between neighbouring values is `64`
/// at `1e9` and `65536` at `1e12`, against `f32::EPSILON` (about `1.2e-7`) at `1.0`. At the bound
/// a position resolves to 64 metres, which is coarse but finite.
///
/// `tests/physics3d_magnitude_probe.rs` records a point projection past this bound.
pub const MAX_COLLIDER_MAGNITUDE: f32 = 1.0e9;

/// Largest absolute coordinate a query accepts, and the position past which a dynamic body is disabled.
///
/// This is a game-world policy. The value stays `1.0e7`.
/// On 2026-10-27, rapier 0.36.1 did not panic at or below it.
/// `tests/physics3d_magnitude_probe.rs` `broad_phase_extent_scan` stepped a dynamic box
/// (`PhysicsPipeline::step`, not [`PhysicsWorld3D::step`]) and ran a ray, a point and a shape
/// query on a unit floor, with no export guard, at `1.0e6`, `1.0e7`, `1.0e8`, `4.9e8`, `8.4e8`,
/// `1.0e9`, `1.2e9`, `2.0e9` and `2.5e9`. Every call returned.
pub const MAX_WORLD_EXTENT: f32 = 1.0e7;

/// Default linear-speed cap, in metres per second.
pub const DEFAULT_MAX_LINEAR_VELOCITY: f32 = 400.0;

const MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS: usize = 16;

/// `user_data` of a body whose own mass is its total: its colliders weigh nothing.
const TOTAL_MASS: u128 = 1;

const REASON_NON_FINITE: u32 = 0;
const REASON_OUT_OF_BOUNDS: u32 = 1;
const REASON_VELOCITY: u32 = 2;
/// Room for 16 `[slot, reason]` pairs. `step` does not grow this buffer when nothing is disabled.
const DISABLED_SLOT_CAPACITY: usize = 32;

impl PhysicsWorld3D {
    /// Create a new 3D physics world with the given gravity vector.
    ///
    /// # Arguments
    /// * `gravity_x` — X component of gravity (m/s²).
    /// * `gravity_y` — Y component of gravity (m/s²). Typical value: `-9.81`.
    /// * `gravity_z` — Z component of gravity (m/s²).
    pub fn new(gravity_x: f32, gravity_y: f32, gravity_z: f32) -> Self {
        let mut world = PhysicsWorld3D {
            pipeline: PhysicsPipeline::new(),
            gravity: Vector::new(gravity_x, gravity_y, gravity_z),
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
            entity_handles: FxHashMap::default(),
            collider_handles: FxHashMap::default(),
            sensor_states: FxHashMap::default(),
            quality_preset: QualityPreset::Medium,
            next_joint_id: 0,
            joint_handles: FxHashMap::default(),
            cc_controllers: FxHashMap::default(),
            cc_slot_indices: FxHashMap::default(),
            next_cc_slot: 0,
            cc_free_slots: Vec::new(),
            handle_to_entity: FxHashMap::default(),
            collision_events: CollisionEventBuffer3D::new(),
            cc_state: [0.0; MAX_CC_ENTITIES * CC_STATE_STRIDE],
            character_meets: MeetList::EMPTY,
            no_bodies: RigidBodySet::new(),
            max_linear_velocity: DEFAULT_MAX_LINEAR_VELOCITY,
            disabled_slots: Vec::with_capacity(DISABLED_SLOT_CAPACITY),
            dormant_slots: FxHashSet::default(),
            forced_bodies: FxHashSet::default(),
            pending_poses: FxHashSet::default(),
            dynamic_pose_scratch: Vec::new(),
            stale_contacts: false,
        };
        // Apply the default quality preset so solver parameters are consistent.
        world.apply_quality_config(solver_config(QualityPreset::Medium));
        world.integration_params.normalized_max_linear_velocity = DEFAULT_MAX_LINEAR_VELOCITY;
        world
    }

    // ── Quality preset ────────────────────────────────────────────────────────

    /// Apply a [`SolverConfig`] directly to the integration parameters.
    fn apply_quality_config(&mut self, cfg: SolverConfig) {
        self.integration_params.num_solver_iterations =
            NonZeroUsize::new(cfg.num_solver_iterations)
                .unwrap_or(NonZeroUsize::MIN)
                .get();
        self.integration_params
            .num_internal_stabilization_iterations = cfg.num_internal_stabilization_iterations;
        self.integration_params.max_ccd_substeps = cfg.max_ccd_substeps;
    }

    /// Select a quality preset, updating solver iteration counts immediately.
    ///
    /// | Preset  | Solver iters | Stabilization iters | CCD substeps |
    /// |---------|:------------:|:-------------------:|:------------:|
    /// | Low     | 2            | 1                   | 1            |
    /// | Medium  | 4            | 2                   | 1            |
    /// | High    | 8            | 3                   | 2            |
    /// | Esport  | 10           | 4                   | 4            |
    ///
    /// # Arguments
    /// * `preset` — `0` = Low, `1` = Medium, `2` = High, `3` = Esport.
    ///   Any unrecognised value maps to `Medium`.
    pub fn set_quality(&mut self, preset: u8) {
        let q = QualityPreset::from_u8(preset);
        self.quality_preset = q;
        self.apply_quality_config(solver_config(q));
    }

    // ── Event coalescing ──────────────────────────────────────────────────────

    /// Merges the contact events of a step, per pair of colliders: the first one stays, and the
    /// last one when it is of the other kind. Off until called; it applies from the next step.
    pub fn set_event_coalescing(&mut self, enabled: bool) {
        self.collision_events.merge.set_on(enabled);
    }

    // ── Collision event buffer API ────────────────────────────────────────────

    /// Return a raw pointer to the start of the 3D collision event ring buffer.
    ///
    /// The buffer is allocated in WASM linear memory and is valid for the
    /// lifetime of the module. JavaScript should wrap it in a `Uint8Array` view
    /// of length `get_collision_event_count() * EVENT_STRIDE_3D`.
    ///
    /// # Returns
    /// Pointer (as `usize`) to the start of the [`PhysicsCollisionEvent3D`] array.
    pub fn get_collision_events_ptr(&self) -> usize {
        self.collision_events.as_ptr() as usize
    }

    /// Return the number of collision events written since the last [`step`] call.
    pub fn get_collision_event_count(&self) -> u32 {
        self.collision_events.len() as u32
    }

    /// Clear (consume) all pending collision events.
    ///
    /// Call this after JavaScript has finished reading the event buffer to
    /// signal that the events have been processed. The next [`step`] call also
    /// implicitly clears the buffer.
    pub fn consume_events(&mut self) {
        self.collision_events.clear();
    }

    // ── Sensor state ──────────────────────────────────────────────────────────

    /// Return the sensor state for a collider as a packed `u64`.
    ///
    /// Bit layout: `bits 0–31 = contact_count (u32)`, `bit 32 = is_active (bool)`.
    ///
    /// Returns `0` (inactive, zero contacts) if no state has been recorded for
    /// the given pair.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `sensor_id`    — Stable collider ID used when the sensor was created.
    pub fn get_sensor_state(&self, entity_index: u32, sensor_id: u32) -> u64 {
        let (count, active) = self
            .sensor_states
            .get(&(entity_index, sensor_id))
            .copied()
            .unwrap_or((0, false));
        (count as u64) | ((active as u64) << 32)
    }

    /// Manually override the sensor state for a collider.
    ///
    /// Normally sensor state is derived automatically from collision events
    /// produced during [`step`]. Use this method when you need to reset or
    /// pre-populate the state from the JavaScript side.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `sensor_id`    — Stable collider ID.
    /// * `is_active`    — Whether the sensor is currently overlapping.
    /// * `count`        — Number of concurrent overlapping contacts.
    pub fn update_sensor_state(
        &mut self,
        entity_index: u32,
        sensor_id: u32,
        is_active: bool,
        count: u32,
    ) {
        self.sensor_states
            .insert((entity_index, sensor_id), (count, is_active));
    }

    // ── Collider management ───────────────────────────────────────────────────

    /// Build [`InteractionGroups`] from raw bitmask values.
    ///
    /// Rapier uses a `Group` bitflags type; this helper converts the plain
    /// `u32` values from the WASM API into the correct type.
    #[inline]
    fn make_interaction_groups(layer_bits: u32, mask_bits: u32) -> InteractionGroups {
        InteractionGroups::new(
            Group::from_bits_truncate(layer_bits),
            Group::from_bits_truncate(mask_bits),
            // One side of a link is enough.
            InteractionTestMode::Or,
        )
    }

    /// Finish configuring a [`ColliderBuilder`] with the shared collider
    /// parameters common to all shape types, then insert it.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when `entity_index` has no body,
    /// [`Physics3DError::InvalidCollider`] when an offset, friction or restitution is refused, and
    /// [`Physics3DError::ColliderAlreadyExists`] when `(entity_index, collider_id)` is already
    /// registered. The id is checked last: the shape builders have already validated their
    /// values, and nothing is inserted or overwritten on error.
    fn insert_collider(
        &mut self,
        entity_index: u32,
        params: ColliderParams,
        builder: ColliderBuilder,
    ) -> Result<(), Physics3DError> {
        let body_handle = self.require_body(entity_index)?;
        check_collider_params(&params)?;
        self.require_free_collider_id(entity_index, params.collider_id)?;

        let body = self.rigid_body_set.get(body_handle);
        let builder = if body.is_some_and(|body| body.user_data == TOTAL_MASS) {
            builder.density(0.0)
        } else {
            builder
        };
        let groups = Self::make_interaction_groups(params.layer_bits, params.mask_bits);
        let collider = builder
            .translation(Vector::new(
                params.offset_x,
                params.offset_y,
                params.offset_z,
            ))
            .sensor(params.is_sensor)
            .active_collision_types(active_collision_types(params.is_sensor))
            .friction(params.friction)
            .restitution(params.restitution)
            .collision_groups(groups)
            .active_events(ActiveEvents::COLLISION_EVENTS);
        let ids = pack_user_data(entity_index, params.collider_id);
        let collider = mass::build_with_ids(collider, ids);

        let ch =
            self.collider_set
                .insert_with_parent(collider, body_handle, &mut self.rigid_body_set);
        self.collider_handles
            .insert((entity_index, params.collider_id), ch);
        self.recount_mass(body_handle);
        Ok(())
    }

    /// Refuse a collider id that is already registered for `entity_index`.
    ///
    /// # Errors
    /// Returns [`Physics3DError::ColliderAlreadyExists`] when the key is in the registry.
    fn require_free_collider_id(
        &self,
        entity_index: u32,
        collider_id: u32,
    ) -> Result<(), Physics3DError> {
        if self
            .collider_handles
            .contains_key(&(entity_index, collider_id))
        {
            return Err(Physics3DError::ColliderAlreadyExists {
                slot: entity_index,
                collider_id,
            });
        }
        Ok(())
    }

    /// Look up the rigid body registered for `entity_index`.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when no body is registered.
    fn require_body(&self, entity_index: u32) -> Result<RigidBodyHandle, Physics3DError> {
        self.entity_handles
            .get(&entity_index)
            .copied()
            .ok_or(Physics3DError::BodyNotFound { slot: entity_index })
    }

    // ── Body kind ─────────────────────────────────────────────────────────────

    /// Return the body kind discriminant for an entity.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Returns
    /// `0` = Fixed, `1` = Dynamic, `2` = KinematicPositionBased.
    /// Returns `255` if the entity has no registered body.
    pub fn get_body_kind(&self, entity_index: u32) -> u8 {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            return 255;
        };
        let Some(body) = self.rigid_body_set.get(handle) else {
            return 255;
        };
        body_type_to_kind(body.body_type())
    }

    /// Change the body kind of an existing body.
    ///
    /// Use this to switch a body between fixed, dynamic, and kinematic at
    /// runtime (e.g. picking up a static object).
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `kind`         — `0` = Fixed, `1` = Dynamic, `2` = KinematicPositionBased.
    ///
    /// # Returns
    /// `true` on success, `false` if the entity has no registered body.
    pub fn set_body_kind(&mut self, entity_index: u32, kind: u8) -> bool {
        let Some(&handle) = self.entity_handles.get(&entity_index) else {
            debug_warn!("set_body_kind(entity={}): no registered body", entity_index);
            return false;
        };
        let Some(body) = self.rigid_body_set.get_mut(handle) else {
            debug_warn!(
                "set_body_kind(entity={}): body handle became invalid",
                entity_index
            );
            return false;
        };
        body.set_body_type(kind_to_body_type(kind), true);
        self.recount_mass(handle);
        true
    }
}

/// ABI shim. The live CC state is on each `PhysicsWorld3D`.
///
/// Returns a null pointer. Call `Engine::physics3d_get_cc_sab_ptr`.
pub fn get_cc_sab_ptr() -> *const f32 {
    std::ptr::null()
}

impl PhysicsWorld3D {
    /// Pointer to this world's character-controller state.
    pub fn cc_state_ptr(&self) -> *const f32 {
        self.cc_state.as_ptr()
    }
}

/// Returns the maximum number of simultaneous character controllers.
pub fn max_cc_entities() -> u32 {
    MAX_CC_ENTITIES as u32
}

// ─── Tests ────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod character_shape_tests;
#[cfg(test)]
mod character_tests;
#[cfg(test)]
mod event_merge_tests;
#[cfg(test)]
mod mass_tests;
#[cfg(test)]
mod world_tests;
