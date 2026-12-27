use super::points::{replace_joint_contacts, same_run};
use super::tilemap_seam::{ChunkBoxes, FLUSH};
use super::*;
use crate::physics_common::events::SENSOR_PAIR;

/// The world normal from collider 1 to collider 2: the manifold of the deepest contact, else
/// the first one, else zero. A compound pair can have an empty first manifold.
fn contact_normal(pair: &ContactPair) -> Vector {
    pair.find_deepest_contact()
        .map(|(manifold, _)| manifold)
        .or_else(|| pair.manifolds().first())
        .map_or(Vector::ZERO, |manifold| manifold.data.normal)
}

/// The event the handler stores, or `None` when a collider is unknown or its entity is `u32::MAX`.
/// A collider in `removed` sets `flags` bit 1 (value 2) for side A, bit 2 (value 4) for side B.
/// A sensor pair sets [`SENSOR_PAIR`].
fn collision_record(
    colliders: &ColliderSet,
    removed: &FxHashMap<ColliderHandle, u128>,
    event: CollisionEvent,
    contact_pair: Option<&ContactPair>,
) -> Option<StaticCollisionEvent> {
    let mut flags = u8::from(event.started());
    if event.sensor() {
        flags |= SENSOR_PAIR;
    }
    let mut side = |handle: ColliderHandle, bit: u8| {
        let data = colliders.get(handle).map(|c| c.user_data).or_else(|| {
            removed.get(&handle).map(|&data| {
                flags |= bit;
                data
            })
        });
        data.map_or((u32::MAX, None), unpack_collider_user_data)
    };
    let (ea, ca) = side(event.collider1(), 2);
    let (eb, cb) = side(event.collider2(), 4);
    if ea == u32::MAX || eb == u32::MAX {
        return None;
    }
    // Zero for an ended contact, so nothing is left over from an old step. A sensor has no pair.
    let normal = contact_pair
        .filter(|_| event.started())
        .map_or(Vector::ZERO, contact_normal);
    Some(StaticCollisionEvent {
        entity_a: ea,
        entity_b: eb,
        collider_a_id: ca.unwrap_or(u32::MAX),
        collider_b_id: cb.unwrap_or(u32::MAX),
        flags,
        normal: [normal.x, normal.y],
    })
}

impl EventHandler for EventCollector<'_> {
    fn handle_collision_event(
        &self,
        _bodies: &RigidBodySet,
        colliders: &ColliderSet,
        event: CollisionEvent,
        contact_pair: Option<&ContactPair>,
    ) {
        let mut guard = self.buf.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(record) = collision_record(colliders, &guard.removed, event, contact_pair) {
            guard.push_of(event.collider1(), event.collider2(), record);
        }
    }

    fn handle_contact_force_event(
        &self,
        _dt: f32,
        _bodies: &RigidBodySet,
        _colliders: &ColliderSet,
        _contact_pair: &ContactPair,
        _total_force_magnitude: f32,
    ) {
    }

    fn handle_soft_body_tear_event(&self, _soft_bodies: &SoftBodySet, _event: &SoftBodyTearEvent) {}
}

/// The latches of `update_as_oneway_platform`, which `hold_face` shares. `BELOW` is for a pair
/// that passes through: `StepHooks` gives it back as `FORBIDDEN`, so Rapier never reads it.
const ALLOWED: u32 = 1;
const FORBIDDEN: u32 = 2;
const BELOW: u32 = 3;

/// The holding side of a one-way collider: `normal`, out of it and in its frame, is within 45
/// degrees of `up`, the angle of `OneWayHooks`.
pub(super) fn holds(normal: Vector, up: Vector) -> bool {
    normal.dot(up) >= std::f32::consts::FRAC_1_SQRT_2
}

/// A one-way polyline, the other collider, and a segment that collider met from below.
type Passing = (ColliderHandle, ColliderHandle, u32);

/// The segments met from below by the bodies that pass through a one-way polyline, which no
/// segment of it holds. A segment of the same run is latched when reached, as the only one of a
/// line of 2 points is. A floor under a roof of the line is not in its run. Empty most steps.
fn passing_segments(
    narrow_phase: &NarrowPhase,
    colliders: &ColliderSet,
    one_way: &FxHashSet<ColliderHandle>,
    up: Vector,
) -> Vec<Passing> {
    let mut passing = Vec::new();
    for &line in one_way {
        let shape = colliders.get(line).map(Collider::shape);
        if shape.and_then(|shape| shape.as_polyline()).is_none() {
            continue;
        }
        for pair in narrow_phase.contact_pairs_with(line) {
            let held = |manifold: &ContactManifold| !manifold.data.solver_contacts.is_empty();
            if pair.manifolds().iter().any(held) {
                continue;
            }
            let is_first = pair.collider1 == line;
            let other = if is_first {
                pair.collider2
            } else {
                pair.collider1
            };
            for manifold in pair.manifolds() {
                let (segment, out) = if is_first {
                    (manifold.subshape1, manifold.local_n1)
                } else {
                    (manifold.subshape2, manifold.local_n2)
                };
                let below = match manifold.data.user_data {
                    BELOW => true,
                    FORBIDDEN => holds(-out, up),
                    _ => false,
                };
                if below && manifold.points.iter().any(|point| point.dist <= 0.0) {
                    passing.push((line, other, segment));
                }
            }
        }
    }
    passing
}

/// The hooks of a step: the seams of the chunks, then the one-way ones for the segments that are
/// not passed through.
struct StepHooks<'a> {
    one_way: OneWayHooks<'a>,
    passing: Vec<Passing>,
    chunks: &'a ChunkBoxes,
    /// World units.
    flush: f32,
}

impl StepHooks<'_> {
    /// Whether the manifold is on a segment in the run of one its body met from below.
    fn passes(&self, context: &ContactModificationContext, segments: [u32; 2]) -> bool {
        let pair = (context.collider1, context.collider2);
        self.passing.iter().any(|&(line, other, from)| {
            let segment = if pair == (line, other) {
                segments[0]
            } else if pair == (other, line) {
                segments[1]
            } else {
                return false;
            };
            let shape = context.colliders.get(line).map(Collider::shape);
            let line = shape.and_then(|shape| shape.as_polyline());
            line.is_some_and(|line| same_run(line, from, segment, self.one_way.up))
        })
    }
}

impl PhysicsHooks for StepHooks<'_> {
    fn modify_solver_contacts(&self, context: &mut ContactModificationContext) {
        // Nothing left: the one-way latch must not read a contact that is not there.
        if self.chunks.uncover(context, self.flush) {
            return;
        }
        let segments = context
            .rigid_mut()
            .map(|rigid| [rigid.manifold.subshape1, rigid.manifold.subshape2]);
        let passing = segments.is_some_and(|segments| self.passes(context, segments));
        if let Some(rigid) = context.rigid_mut() {
            if passing {
                *rigid.user_data = BELOW;
                rigid.solver_contacts.clear();
                return;
            }
            if *rigid.user_data == BELOW {
                *rigid.user_data = FORBIDDEN;
            }
        }
        self.one_way.modify_solver_contacts(context);
    }
}

impl PhysicsHooks for OneWayHooks<'_> {
    fn modify_solver_contacts(&self, context: &mut ContactModificationContext) {
        if let Some((line, face, out)) = replace_joint_contacts(context) {
            if self.set.contains(&line) {
                hold_face(context, face, out, self.up);
                return;
            }
        }
        let is_c1 = self.set.contains(&context.collider1);
        let is_c2 = self.set.contains(&context.collider2);
        if !is_c1 && !is_c2 {
            return;
        }
        // The allowed normal points out of collider 1, in its frame. A platform that is
        // collider 2 sends its held side there, so the turn of the other body never counts.
        let allowed = if is_c1 {
            self.up
        } else {
            let colliders = context.colliders;
            let pair = (
                colliders.get(context.collider1),
                colliders.get(context.collider2),
            );
            let (Some(first), Some(second)) = pair else {
                return;
            };
            first.rotation().inverse() * (second.rotation() * -self.up)
        };
        context.update_as_oneway_platform(allowed, std::f32::consts::FRAC_PI_4);
    }
}

/// One-way at a joint: the line holds a face within 45 degrees of its up, all in its frame.
/// Rapier's latch reads the normal of Parry, `out`, which at a joint can lie across the line: it
/// would let a box from above fall through. This one latches on a body that penetrates with `out`
/// towards the far face, so a jump that barely passes the line falls back, until both part.
fn hold_face(context: &mut ContactModificationContext, face: Vector, out: Vector, up: Vector) {
    let Some(rigid) = context.rigid_mut() else {
        return;
    };
    let held = holds(face, up);
    let apart = rigid.manifold.points.iter().all(|point| point.dist > 0.0);
    if held && (*rigid.user_data != FORBIDDEN || apart) {
        if *rigid.user_data == FORBIDDEN {
            *rigid.user_data = ALLOWED;
        }
        return;
    }
    // An `out` along the line says nothing of the side the body came from.
    if !held && !apart && out.dot(face) > 0.1 {
        *rigid.user_data = FORBIDDEN;
    }
    rigid.solver_contacts.clear();
}

impl PhysicsWorld {
    /// Against the sign of `gravity.y`, +Y when it is zero: the holding side of a one-way
    /// collider in its frame, and the up of the character move.
    pub(super) fn up(&self) -> Vector {
        Vector::Y * if self.gravity.y > 0.0 { -1.0 } else { 1.0 }
    }

    /// Whether the rigid body in `slot` is enabled.
    ///
    /// A missing slot is `false`. Reads Rapier `RigidBody::is_enabled` and
    /// does not change the body.
    pub fn is_body_enabled(&self, slot: u32) -> bool {
        let Some(&handle) = self.entity_to_body.get(&slot) else {
            return false;
        };
        let Some(body) = self.rigid_body_set.get(handle) else {
            return false;
        };
        body.is_enabled()
    }

    /// Drains disabled-slot records as interleaved `[slot, code, ...]` pairs.
    ///
    /// Codes are `0` non-finite, `1` out-of-bounds, `2` velocity.
    /// A Rapier-quarantined body is code `0` in this list.
    /// An empty list returns `Vec::new` and keeps this world's spare capacity.
    pub fn take_disabled_slots(&mut self) -> Vec<u32> {
        if self.disabled_slots.is_empty() {
            return Vec::new();
        }
        std::mem::replace(
            &mut self.disabled_slots,
            Vec::with_capacity(DISABLED_SLOT_CAPACITY),
        )
    }

    /// Stores `value`, in world units per second, when it is finite and greater than zero.
    ///
    /// Also gives Rapier the per-substep linear cap `value / length_unit`: Rapier
    /// multiplies it by the length unit again.
    /// Returns `false` and keeps both caps otherwise.
    pub fn set_max_linear_velocity(&mut self, value: f32) -> bool {
        if !value.is_finite() || value <= 0.0 {
            return false;
        }
        self.max_linear_velocity = value;
        self.integration_params.normalized_max_linear_velocity = value / self.length_unit;
        true
    }

    /// Advances the simulation by `delta` seconds.
    ///
    /// A delta that is not finite, or is outside `0..=1`, is refused and the
    /// world is not stepped. Dynamic bodies that are non-finite or past
    /// [`MAX_WORLD_EXTENT`] are disabled and recorded. A faster body is scaled
    /// to [`Self::set_max_linear_velocity`]'s cap and is not disabled for that
    /// alone. Rapier-quarantined bodies are reported too, as non-finite.
    /// Pairs appended during this step are then ordered by slot.
    /// The other bodies still step.
    ///
    /// # Errors
    /// Returns [`Physics2DError::InvalidStepDelta`] when `delta` is refused.
    pub fn step(&mut self, delta: f32) -> Result<(), Physics2DError> {
        reject_step_delta(delta)?;
        let recorded = self.disabled_slots.len();
        self.guard_dynamic_bodies(delta);
        // After the guard: a body it disabled takes no part.
        self.update_default_ccd(delta);
        self.integration_params.dt = delta;
        self.collision_events.clear();
        let up = self.up();
        let hooks = StepHooks {
            passing: passing_segments(
                &self.narrow_phase,
                &self.collider_set,
                &self.one_way_colliders,
                up,
            ),
            one_way: OneWayHooks {
                set: &self.one_way_colliders,
                up,
            },
            chunks: &self.chunk_boxes,
            flush: FLUSH * self.length_unit,
        };
        {
            let collector = EventCollector {
                buf: Mutex::new(&mut self.collision_events),
            };

            self.pipeline.step(
                self.gravity,
                &self.integration_params,
                &mut self.island_manager,
                &mut self.broad_phase,
                &mut self.narrow_phase,
                &mut self.rigid_body_set,
                &mut self.collider_set,
                &mut self.impulse_joint_set,
                &mut self.multibody_joint_set,
                &mut self.soft_bodies,
                &mut self.ccd_solver,
                &hooks,
                &collector,
            );
        }
        self.collision_events.removed.clear();
        self.restore_query_dispatcher();
        self.record_rapier_quarantine();
        if self.disabled_slots.len() > recorded {
            sort_disabled_pairs_by_slot(&mut self.disabled_slots, recorded);
        }
        Ok(())
    }

    /// Disable or clamp dynamic bodies before the broad phase.
    ///
    /// A disabled body is skipped before its pose is read. A push into
    /// `disabled_slots` happens only when a body is disabled.
    fn guard_dynamic_bodies(&mut self, delta: f32) {
        let max_speed = self.max_linear_velocity;
        let PhysicsWorld {
            entity_to_body,
            rigid_body_set,
            disabled_slots,
            ..
        } = self;
        for (&slot, &handle) in entity_to_body.iter() {
            let Some(body) = rigid_body_set.get(handle) else {
                continue;
            };
            if !body.is_dynamic() {
                continue;
            }
            if !body.is_enabled() {
                continue;
            }
            let tx = body.translation().x;
            let ty = body.translation().y;
            let mut vx = body.linvel().x;
            let mut vy = body.linvel().y;
            if linear_state_is_non_finite(tx, ty, vx, vy) {
                disable_recorded(
                    rigid_body_set,
                    disabled_slots,
                    handle,
                    slot,
                    REASON_NON_FINITE,
                );
                continue;
            }
            if translation_leaves_world(tx, ty) {
                disable_recorded(
                    rigid_body_set,
                    disabled_slots,
                    handle,
                    slot,
                    REASON_OUT_OF_BOUNDS,
                );
                continue;
            }
            if linear_speed_exceeds(vx, vy, max_speed) {
                let scaled = scale_linvel(vx, vy, max_speed);
                vx = scaled.0;
                vy = scaled.1;
                if let Some(body) = rigid_body_set.get_mut(handle) {
                    body.set_linvel(Vector::new(vx, vy), true);
                }
            }
            let next_x = tx + vx * delta;
            let next_y = ty + vy * delta;
            if predicted_position_leaves_world(next_x, next_y) {
                disable_recorded(
                    rigid_body_set,
                    disabled_slots,
                    handle,
                    slot,
                    REASON_VELOCITY,
                );
            }
        }
    }

    /// Append `[slot, 0]` for each body Rapier quarantined during the last step.
    ///
    /// An empty report returns before any allocation. A handle with no slot is skipped.
    /// rapier2d 0.36.1 `pipeline/physics_pipeline/quarantine.rs:37`.
    fn record_rapier_quarantine(&mut self) {
        let handles = {
            let bodies = self.pipeline.quarantine().bodies();
            if bodies.is_empty() {
                return;
            }
            bodies.to_vec()
        };
        for handle in handles {
            let Some(&slot) = self.body_to_entity.get(&handle) else {
                continue;
            };
            self.disabled_slots.push(slot);
            self.disabled_slots.push(REASON_NON_FINITE);
        }
    }

    /// Takes the pose scratch and fills it with the poses of the last step (fixed bodies only
    /// with `with_fixed`). [`Self::restore_pose_scratch`] puts the allocation back.
    pub fn take_filled_poses(&mut self, with_fixed: bool) -> Vec<PoseRow> {
        let mut out = std::mem::take(&mut self.pose_scratch);
        out.clear();
        for (&slot, &handle) in &self.entity_to_body {
            let Some(body) = self.rigid_body_set.get(handle) else {
                continue;
            };
            let (pos, rot, fixed) = (body.translation(), body.rotation().angle(), body.is_fixed());
            if !fixed || with_fixed {
                let (x, y, depth) = (pos.x, pos.y, 0);
                out.push(PoseRow {
                    slot,
                    x,
                    y,
                    rot,
                    fixed,
                    depth,
                });
            }
        }
        out
    }

    pub fn restore_pose_scratch(&mut self, poses: Vec<PoseRow>) {
        self.pose_scratch = poses;
    }
}

fn linear_state_is_non_finite(tx: f32, ty: f32, vx: f32, vy: f32) -> bool {
    !tx.is_finite() || !ty.is_finite() || !vx.is_finite() || !vy.is_finite()
}

fn translation_leaves_world(x: f32, y: f32) -> bool {
    x.abs() > MAX_WORLD_EXTENT || y.abs() > MAX_WORLD_EXTENT
}

fn predicted_position_leaves_world(x: f32, y: f32) -> bool {
    x.abs() > MAX_WORLD_EXTENT || y.abs() > MAX_WORLD_EXTENT
}

fn axis_is_zero(value: f32) -> bool {
    value.to_bits() == 0 || value.to_bits() == (-0.0f32).to_bits()
}

fn linear_speed_exceeds(vx: f32, vy: f32, max_speed: f32) -> bool {
    if axis_is_zero(vx) {
        return vy.abs() > max_speed;
    }
    if axis_is_zero(vy) {
        return vx.abs() > max_speed;
    }
    let largest = vx.abs().max(vy.abs());
    let norm = (vx / largest).hypot(vy / largest);
    largest * norm > max_speed
}

/// Scales `(vx, vy)` onto the circle of radius `max_speed`.
///
/// The larger component divides both axes first, so a huge finite pair does
/// not overflow to infinity and collapse to zero.
fn scale_linvel(vx: f32, vy: f32, max_speed: f32) -> (f32, f32) {
    if axis_is_zero(vy) {
        return (max_speed.copysign(vx), 0.0);
    }
    if axis_is_zero(vx) {
        return (0.0, max_speed.copysign(vy));
    }
    let largest = vx.abs().max(vy.abs());
    let nx = vx / largest;
    let ny = vy / largest;
    let norm = nx.hypot(ny);
    let scaled = max_speed / norm;
    (nx * scaled, ny * scaled)
}

/// Orders the `[slot, reason]` pairs appended since `start` by ascending slot.
///
/// Insertion sort. No allocation. Called only when this step disabled a body.
fn sort_disabled_pairs_by_slot(slots: &mut [u32], start: usize) {
    let mut index = start.saturating_add(2);
    while index + 1 < slots.len() {
        let mut cursor = index;
        while cursor >= start + 2 && slots[cursor] < slots[cursor - 2] {
            slots.swap(cursor - 2, cursor);
            slots.swap(cursor - 1, cursor + 1);
            cursor -= 2;
        }
        index += 2;
    }
}

fn disable_recorded(
    rigid_body_set: &mut RigidBodySet,
    disabled_slots: &mut Vec<u32>,
    handle: RigidBodyHandle,
    slot: u32,
    reason: u32,
) {
    if let Some(body) = rigid_body_set.get_mut(handle) {
        body.set_enabled(false);
    }
    disabled_slots.push(slot);
    disabled_slots.push(reason);
}
