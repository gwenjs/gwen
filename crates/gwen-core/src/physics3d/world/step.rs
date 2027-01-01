use super::*;
use crate::physics_common::events::SENSOR_PAIR;
use crate::transform3d::{Quat, Vec3};

/// [`SENSOR_PAIR`] in the `u32` flags of a 3D record.
const SENSOR_BIT: u32 = SENSOR_PAIR as u32;

/// The world normal from collider 1 to collider 2: the manifold of the deepest contact, else
/// the first one, else zero. A mesh or compound pair can have an empty first manifold.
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
) -> Option<PhysicsCollisionEvent3D> {
    let mut flags = u32::from(event.started());
    if event.sensor() {
        flags |= SENSOR_BIT;
    }
    let mut side = |handle: ColliderHandle, bit: u32| {
        let data = colliders.get(handle).map(|c| c.user_data).or_else(|| {
            removed.get(&handle).map(|&data| {
                flags |= bit;
                data
            })
        });
        data.map_or((u32::MAX, None), unpack_user_data)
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
    Some(PhysicsCollisionEvent3D {
        entity_a: ea,
        entity_b: eb,
        flags,
        collider_a_id: ca.unwrap_or(u32::MAX),
        collider_b_id: cb.unwrap_or(u32::MAX),
        normal: [normal.x, normal.y, normal.z],
    })
}

impl EventHandler for EventCollector3D<'_> {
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

/// Gives a contact of a one-way collider its solid side: the local `up` of that collider. Only a
/// one-way collider has the hook on, so no list of them is kept.
struct OneWayHooks {
    /// The held side of a platform, in the frame of its collider.
    up: Vector,
}

impl PhysicsHooks for OneWayHooks {
    fn modify_solver_contacts(&self, context: &mut ContactModificationContext) {
        let colliders = context.colliders;
        let pair = (
            colliders.get(context.collider1),
            colliders.get(context.collider2),
        );
        let (Some(first), Some(second)) = pair else {
            return;
        };
        // The allowed normal points out of the first collider, in its frame.
        let hooks = first.active_hooks();
        let allowed = if hooks.contains(ActiveHooks::MODIFY_SOLVER_CONTACTS) {
            self.up
        } else {
            first.rotation().inverse() * (second.rotation() * -self.up)
        };
        context.update_as_oneway_platform(allowed, std::f32::consts::FRAC_PI_4);
    }
}

impl PhysicsWorld3D {
    // ── Simulation step ───────────────────────────────────────────────────────

    /// Whether the rigid body in `slot` is enabled.
    ///
    /// A missing slot is `false`. Reads Rapier `RigidBody::is_enabled` and
    /// does not change the body.
    pub fn is_body_enabled(&self, slot: u32) -> bool {
        let Some(&handle) = self.entity_handles.get(&slot) else {
            return false;
        };
        let Some(body) = self.rigid_body_set.get(handle) else {
            return false;
        };
        body.is_enabled()
    }

    /// Drains disabled-slot records as interleaved `[slot, code, ...]` pairs.
    ///
    /// A Rapier-quarantined body is code `0` in this list.
    ///
    /// Codes are `0` non-finite, `1` out-of-bounds, `2` velocity.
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

    /// Stores `value` when it is finite and greater than zero.
    ///
    /// Also stores it as the simulation's per-substep linear cap.
    /// Returns `false` and keeps both caps otherwise.
    pub fn set_max_linear_velocity(&mut self, value: f32) -> bool {
        if !value.is_finite() || value <= 0.0 {
            return false;
        }
        self.max_linear_velocity = value;
        self.integration_params.normalized_max_linear_velocity = value;
        true
    }

    /// Refuse a ray whose origin, direction or `max_dist` cannot be sent to Rapier.
    ///
    /// Origin axes are checked `ox`, then `oy`, then `oz`. Direction components are
    /// checked `dx`, then `dy`, then `dz`, then the all-zero direction. A direction
    /// has no extent bound. `max_dist` must be finite and `>= 0`. The world is not touched.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn reject_cast_ray(
        ox: f32,
        oy: f32,
        oz: f32,
        dx: f32,
        dy: f32,
        dz: f32,
        max_dist: f32,
    ) -> Result<(), Physics3DError> {
        reject_query_coordinate("ox", ox)?;
        reject_query_coordinate("oy", oy)?;
        reject_query_coordinate("oz", oz)?;
        reject_query_direction(dx, dy, dz)?;
        reject_query_max_dist(max_dist)?;
        Ok(())
    }

    /// Refuse a point that is not finite or sits outside [`MAX_WORLD_EXTENT`].
    ///
    /// `px` is checked before `py`, then `pz`. The world is not touched.
    ///
    /// This is an input guard on the query point. `trimesh_builder` runs
    /// `check_collider_coordinate` on every vertex (`world.rs:529-531`, cap `1e9`).
    /// `decoded_mesh_is_valid` applies that cap on the `load_bvh_collider` path
    /// (`world.rs:614-617`).
    /// Probe cases `mesh pose fixed 1e19 1m`, `mesh pose fixed 1e19 cap`,
    /// `mesh pose fixed 1e30 1m`, `mesh pose fixed 1e30 cap`, `mesh pose fixed max 1m`,
    /// `mesh pose fixed max cap`, `mesh pose kinematic 1e19 1m` and
    /// `mesh pose kinematic 1e19 cap` (`tests/physics3d_float_probe.rs`) use a pose up to
    /// `f32::MAX` and do not panic.
    pub fn reject_project_point(px: f32, py: f32, pz: f32) -> Result<(), Physics3DError> {
        reject_query_coordinate("px", px)?;
        reject_query_coordinate("py", py)?;
        reject_query_coordinate("pz", pz)?;
        Ok(())
    }

    /// Refuse a shape cast before Rapier sees it.
    ///
    /// Pose `x`, `y`, `z` go through `check_collider_coordinate`. For shape types
    /// `0` (box), `1` (ball) and `2` (capsule), `p0`, `p1` and `p2` go through
    /// `check_collider_size`. Any other type leaves the sizes alone. Direction and
    /// `max_dist` use the ray rule. Rotation is not checked: the float probe does not
    /// panic on a hostile quaternion.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn reject_cast_shape(
        pos_x: f32,
        pos_y: f32,
        pos_z: f32,
        dir_x: f32,
        dir_y: f32,
        dir_z: f32,
        shape_type: u32,
        p0: f32,
        p1: f32,
        p2: f32,
        max_dist: f32,
    ) -> Result<(), Physics3DError> {
        check_collider_coordinate(pos_x)?;
        check_collider_coordinate(pos_y)?;
        check_collider_coordinate(pos_z)?;
        if shape_type == 0 || shape_type == 1 || shape_type == 2 {
            check_collider_size(p0)?;
            check_collider_size(p1)?;
            check_collider_size(p2)?;
        }
        reject_query_direction(dir_x, dir_y, dir_z)?;
        reject_query_max_dist(max_dist)?;
        Ok(())
    }

    /// Before its first step, gives each body built without a pose what `of` answers for its
    /// slot. A refused `delta` leaves every body waiting.
    pub(crate) fn place_pending(
        &mut self,
        delta: f32,
        mut of: impl FnMut(u32) -> Option<(Vec3, Quat)>,
    ) -> Result<(), Physics3DError> {
        reject_step_delta(delta)?;
        for slot in std::mem::take(&mut self.pending_poses) {
            let handle = self.entity_handles.get(&slot);
            let body = handle.and_then(|&handle| self.rigid_body_set.get_mut(handle));
            let Some((body, (at, turn))) = body.zip(of(slot)) else {
                continue;
            };
            let rotation = Rotation::from_xyzw(turn.x, turn.y, turn.z, turn.w);
            let iso = Pose::from_parts(Vector::new(at.x, at.y, at.z), rotation);
            body.set_position(iso, true);
        }
        Ok(())
    }

    /// Advance the simulation by `delta` seconds.
    ///
    /// A delta that is not finite, or is outside `0..=1`, is refused and the
    /// world is not stepped. Dynamic bodies that are non-finite or past
    /// [`MAX_WORLD_EXTENT`] are disabled and recorded. A faster body is scaled
    /// to [`Self::set_max_linear_velocity`]'s cap and is not disabled for that
    /// alone. Rapier-quarantined bodies are reported too, as non-finite.
    /// Pairs appended during this step are then ordered by slot.
    /// The other bodies still step.
    ///
    /// A step with `delta` above zero uses the forces and torques given since the last one,
    /// then clears them. A refused `delta` and `delta == 0.0` keep them.
    ///
    /// Drains Rapier collision events into the static ring buffer defined in
    /// [`crate::physics3d::events`] and updates sensor states from
    /// started/stopped contact events.
    ///
    /// # Errors
    /// Returns [`Physics3DError::InvalidStepDelta`] when `delta` is refused.
    pub fn step(&mut self, delta: f32) -> Result<(), Physics3DError> {
        reject_step_delta(delta)?;
        let recorded = self.disabled_slots.len();
        self.guard_dynamic_bodies(delta);
        self.keep_driven_awake();
        // A step of no time turns no hero: each wish waits for the next one.
        if delta > 0.0 {
            self.turn_characters();
        }
        self.integration_params.dt = delta;
        self.collision_events.clear();
        {
            let collector = EventCollector3D {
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
                &OneWayHooks {
                    // Against the sign of `gravity.y`; +Y when it is zero.
                    up: if self.gravity.y > 0.0 {
                        -Vector::Y
                    } else {
                        Vector::Y
                    },
                },
                &collector,
            );
        }
        // A step of no time used no force: the calls wait for the next one.
        if delta > 0.0 {
            self.clear_used_forces();
        }
        self.collision_events.removed.clear();
        self.restore_query_dispatcher();
        self.record_rapier_quarantine();
        if self.disabled_slots.len() > recorded {
            sort_disabled_pairs_by_slot(&mut self.disabled_slots, recorded);
        }

        // Post-step: update sensor_states from the event buffer that was just
        // populated by EventCollector3D.  We read back the ring buffer here so
        // we don't need a second event channel.
        self.update_sensor_states_from_events();
        Ok(())
    }

    /// Disable or clamp dynamic bodies before the broad phase.
    ///
    /// A disabled body is skipped before its pose is read. A push into
    /// `disabled_slots` happens only when a body is disabled.
    fn guard_dynamic_bodies(&mut self, delta: f32) {
        let max_speed = self.max_linear_velocity;
        let PhysicsWorld3D {
            entity_handles,
            rigid_body_set,
            disabled_slots,
            ..
        } = self;
        for (&slot, &handle) in entity_handles.iter() {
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
            let tz = body.translation().z;
            let mut vx = body.linvel().x;
            let mut vy = body.linvel().y;
            let mut vz = body.linvel().z;
            if linear_state_is_non_finite(tx, ty, tz, vx, vy, vz) {
                disable_recorded(
                    rigid_body_set,
                    disabled_slots,
                    handle,
                    slot,
                    REASON_NON_FINITE,
                );
                continue;
            }
            if translation_leaves_world(tx, ty, tz) {
                disable_recorded(
                    rigid_body_set,
                    disabled_slots,
                    handle,
                    slot,
                    REASON_OUT_OF_BOUNDS,
                );
                continue;
            }
            if linear_speed_exceeds(vx, vy, vz, max_speed) {
                let scaled = scale_linvel(vx, vy, vz, max_speed);
                vx = scaled.0;
                vy = scaled.1;
                vz = scaled.2;
                if let Some(body) = rigid_body_set.get_mut(handle) {
                    body.set_linvel(Vector::new(vx, vy, vz), true);
                }
            }
            let next_x = tx + vx * delta;
            let next_y = ty + vy * delta;
            let next_z = tz + vz * delta;
            if predicted_position_leaves_world(next_x, next_y, next_z) {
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

    /// Fills `out` with the poses of the dynamic and kinematic bodies
    /// `(entity index, translation xyz, quaternion xyzw)`.
    ///
    /// Clears `out` and appends into its existing capacity. A missing Rapier
    /// body is skipped. Fixed bodies are not included.
    pub fn write_dynamic_poses(&self, out: &mut Vec<(u32, [f32; 7])>) {
        out.clear();
        for (&index, &handle) in &self.entity_handles {
            let Some(body) = self.rigid_body_set.get(handle) else {
                continue;
            };
            if body.is_fixed() {
                continue;
            }
            let iso = body.position();
            let translation = iso.translation;
            let rotation = iso.rotation;
            out.push((
                index,
                [
                    translation.x,
                    translation.y,
                    translation.z,
                    rotation.x,
                    rotation.y,
                    rotation.z,
                    rotation.w,
                ],
            ));
        }
    }

    /// Takes the pose scratch, fills it, and returns it.
    ///
    /// The caller writes the poses, then [`Self::restore_dynamic_pose_scratch`]
    /// puts the same allocation back.
    pub fn take_filled_dynamic_poses(&mut self) -> Vec<(u32, [f32; 7])> {
        let mut poses = std::mem::take(&mut self.dynamic_pose_scratch);
        self.write_dynamic_poses(&mut poses);
        poses
    }

    /// Puts a pose list back so the next step can reuse its capacity.
    pub fn restore_dynamic_pose_scratch(&mut self, poses: Vec<(u32, [f32; 7])>) {
        self.dynamic_pose_scratch = poses;
    }

    /// Append `[slot, 0]` for each body Rapier quarantined during the last step.
    ///
    /// An empty report returns before any allocation. A handle with no slot is skipped.
    /// rapier3d 0.36.1 `pipeline/physics_pipeline/quarantine.rs:37`.
    fn record_rapier_quarantine(&mut self) {
        let handles = {
            let bodies = self.pipeline.quarantine().bodies();
            if bodies.is_empty() {
                return;
            }
            bodies.to_vec()
        };
        for handle in handles {
            let Some(&slot) = self.handle_to_entity.get(&handle) else {
                continue;
            };
            self.disabled_slots.push(slot);
            self.disabled_slots.push(REASON_NON_FINITE);
        }
    }

    /// Scan the current ring buffer and update `sensor_states`: a contact that starts counts for
    /// a sensor, and an overlap that ends counts for any collider with a state, so that a sensor
    /// made solid or disabled leaves no overlap behind. The end of a solid contact counts for
    /// none: its start did not.
    pub(super) fn update_sensor_states_from_events(&mut self) {
        for i in 0..self.collision_events.len() {
            let event = self.collision_events.get(i);
            let sides = [
                (event.entity_a, event.collider_a_id),
                (event.entity_b, event.collider_b_id),
            ];
            for key in sides {
                if key.1 == u32::MAX {
                    continue;
                }
                if event.flags & 1 != 0 {
                    if self.is_sensor_collider(key.0, key.1) {
                        let entry = self.sensor_states.entry(key).or_insert((0, false));
                        entry.0 = entry.0.saturating_add(1);
                        entry.1 = true;
                    }
                } else if event.flags & SENSOR_BIT != 0 {
                    if let Some(entry) = self.sensor_states.get_mut(&key) {
                        entry.0 = entry.0.saturating_sub(1);
                        entry.1 = entry.0 > 0;
                    }
                }
            }
        }
    }

    /// Returns `true` if the collider registered under `(entity_index, collider_id)`
    /// is marked as a sensor in the Rapier collider set.
    fn is_sensor_collider(&self, entity_index: u32, collider_id: u32) -> bool {
        self.collider_handles
            .get(&(entity_index, collider_id))
            .and_then(|&h| self.collider_set.get(h))
            .map(|c| c.is_sensor())
            .unwrap_or(false)
    }
}
