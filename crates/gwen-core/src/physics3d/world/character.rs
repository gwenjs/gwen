use super::character_meets::Lookout;
use super::*;
use rapier3d::control::CharacterCollision;

/// The most upward contact under a character: unit normal out of the ground, world point on the
/// character, the ground collider, its body (`None` for a collider of the world) and distance.
struct Ground {
    collider: ColliderHandle,
    normal: Vector,
    point: Vector,
    body: Option<RigidBodyHandle>,
    dist: f32,
}

/// Looks under `shape` at `pose`, as far as `reach`, at what `queries` lets through.
/// A contact counts as ground with the threshold of Rapier's own `grounded`.
/// A kinematic body that goes down is looked for farther, by what it falls in `dt`: it alone.
/// A `dt` of zero follows no fall.
fn ground_under(
    queries: &QueryPipeline,
    shape: &dyn Shape,
    pose: &Pose,
    reach: f32,
    dt: f32,
) -> Option<Ground> {
    let near = shape.compute_aabb(pose).loosened(reach);
    let mut aabb = near;
    if dt > 0.0 {
        // No bound on a fall: the whole column under the shape.
        aabb.mins.y = f32::MIN;
    }
    let mut manifolds: Vec<ContactManifold> = Vec::new();
    let mut ground: Option<Ground> = None;
    for (handle, collider) in queries.intersect_aabb_conservative(aabb) {
        let body = collider.parent().and_then(|h| queries.bodies.get(h));
        let fall = body.filter(|b| b.is_kinematic()).map_or(0.0, |b| {
            (-b.velocity_at_point(pose.translation).y * dt).max(0.0)
        });
        let reach = reach + fall;
        // Of the column, only what falls is looked for farther than `near`.
        if fall == 0.0 && dt > 0.0 && !near.intersects(&collider.compute_aabb()) {
            continue;
        }
        manifolds.clear();
        // An unsupported pair of shapes gives no manifold: it is not a ground.
        let _ = DefaultQueryDispatcher.contact_manifolds(
            &pose.inv_mul(collider.position()),
            shape,
            collider.shape(),
            reach,
            &mut manifolds,
            &mut None,
        );
        for manifold in &manifolds {
            // Subtracted from zero, not negated: a flat floor gives `0.0`, never `-0.0`.
            let normal = Vector::ZERO - pose.rotation * manifold.local_n1;
            let touch = manifold.points.iter().filter(|p| p.dist <= reach);
            let Some(touch) = touch.min_by(|a, b| a.dist.total_cmp(&b.dist)) else {
                continue;
            };
            // Two flat grounds differ by a rounding: between them, the nearest one holds.
            let wins = ground.as_ref().map_or(normal.y >= 1.0e-3, |g| {
                let up = normal.y - g.normal.y;
                up > 1.0e-4 || (up > -1.0e-4 && touch.dist < g.dist)
            });
            if wins {
                ground = Some(Ground {
                    collider: handle,
                    normal,
                    point: pose * touch.local_p1,
                    body: collider.parent(),
                    dist: touch.dist,
                });
            }
        }
    }
    ground
}

/// In m/s and rad/s. Under this, a kinematic body stands still: one that is set to the same place
/// at each step reads a rounding.
const STILL: f32 = 1.0e-3;

/// Rapier reads the speed of a kinematic body from its two poses. With a turn, the rounding of the
/// linear one grows with the distance to the origin and with the step rate: under 6 `EPSILON` per
/// metre and per step, as measured.
const ROUNDING: f32 = 8.0 * f32::EPSILON;

/// In m/s. A speed of `body` under this may be a rounding of its poses, at the step rate `inv_dt`.
fn still_speed(body: &RigidBody, inv_dt: f32) -> f32 {
    // Rapier turns around the centre of mass: the farther of it and the body counts.
    let far = body.translation().abs().max(body.center_of_mass().abs());
    STILL.max(ROUNDING * far.max_element() * inv_dt)
}

/// The most a normal points up or down for a body to push the character from the side. Past it the
/// body is a lift: a push along the level would throw the character from under it.
const SIDE: f32 = 0.7;

/// Says whether kinematic bodies are within `margin` of the character and none of them comes at
/// it. A still one does not. A moving one comes when its speed at the contact point, toward the
/// character, is above the still speed; so does one with a shape that has no contact query.
/// `inv_dt` is the rate of the last step, which read their speeds.
fn none_comes(
    queries: &QueryPipeline,
    shape: &dyn Shape,
    pose: &Pose,
    margin: f32,
    inv_dt: f32,
) -> bool {
    let area = shape.compute_aabb(pose).loosened(margin);
    let mut near = queries
        .intersect_aabb_conservative(area)
        .filter_map(|(_, collider)| Some((collider, queries.bodies.get(collider.parent()?)?)))
        .filter(|(_, body)| body.is_kinematic());
    let mut found = false;
    near.all(|(collider, body)| {
        found = true;
        let still = still_speed(body, inv_dt);
        if body.linvel().length() <= still && body.angvel().length() <= STILL {
            return true;
        }
        let at = collider.position();
        rapier3d::parry::query::contact(at, collider.shape(), pose, shape, margin).is_ok_and(
            |contact| {
                // The normal of the body is toward the character.
                contact.is_none_or(|c| body.velocity_at_point(c.point1).dot(c.normal1) <= still)
            },
        )
    }) && found
}

/// Seconds for which the fall stays dropped after a climb rose.
const CLIMB_GRACE: f32 = 0.1;

/// Says whether a step the character can climb is just ahead along `level`: seen from one step
/// higher and past the edge, a walkable face is above its feet.
fn step_ahead(
    queries: &QueryPipeline,
    cc: &KinematicCharacterController,
    shape: &dyn Shape,
    pose: &Pose,
    level: Vector,
) -> bool {
    let (Some(autostep), Some(dir)) = (cc.autostep, level.try_normalize()) else {
        return false;
    };
    let skin = length(cc.offset);
    let lift = length(autostep.max_height) + skin;
    let half = shape.compute_local_aabb().half_extents();
    let mut above = *pose;
    above.translation +=
        Vector::Y * lift + dir * (half.x.max(half.z) + skin + length(autostep.min_width));
    let options = ShapeCastOptions {
        target_distance: skin,
        stop_at_penetration: false,
        max_time_of_impact: lift,
        compute_impact_geometry_on_penetration: true,
    };
    let below = queries.cast_shape(&above, -Vector::Y, shape, options);
    below.is_some_and(|(_, hit)| {
        hit.time_of_impact < lift - 0.01 && hit.normal1.y >= cc.max_slope_climb_angle.cos()
    })
}

/// Moves `shape` from `pose` by `leg` and gives `hit` what stops it. It holds the one call of
/// `move_shape`, which is generic over its closure: a second call is one more copy in the WASM.
fn move_cast(
    cc: &KinematicCharacterController,
    scene: &QueryPipeline,
    (shape, dt): (&dyn Shape, f32),
    (pose, leg): (&Pose, Vector),
    hit: &mut dyn FnMut(CharacterCollision),
) -> Vector {
    cc.move_shape(dt, scene, shape, pose, leg, hit).translation
}

/// The lengths of a controller are all set in metres.
fn length(value: CharacterLength) -> f32 {
    let (CharacterLength::Absolute(metres) | CharacterLength::Relative(metres)) = value;
    metres
}

impl PhysicsWorld3D {
    // ── RFC-09D: Character Controller ─────────────────────────────────────────

    /// Registers a [`KinematicCharacterController`] for the body at `entity_index`.
    ///
    /// The controller is configured from the supplied parameters and stored
    /// internally. Call [`character_controller_move`] every frame to drive the
    /// character, and [`remove_character_controller`] when the entity is
    /// destroyed.
    ///
    /// Inserting a second controller for the same entity replaces the first and keeps its slot.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index. The entity must already have a registered rigid body.
    /// * `step_height` — Maximum height (metres) the controller can step up onto. Pass `0.0` to disable auto-stepping.
    /// * `slope_limit` — Maximum climbable slope angle in **degrees**. Slopes steeper than this are treated as walls.
    /// * `skin_width` — Separation (metres) kept between the character shape and surfaces (`cc.offset`).
    ///   NaN and negative values are refused: parry asserts `amount >= 0.0` in `Aabb::loosened`
    ///   (`parry3d-0.31.1` `src/bounding_volume/aabb.rs:1004`) when the controller moves.
    /// * `snap_to_ground` — Distance (metres) to snap the character to the ground. Pass `0.0` to disable snapping.
    /// * `slide_on_steep_slopes` — When `true` the character slides along steep surfaces instead of stopping.
    /// * `apply_impulses_to_dynamic` — When `true` the controller pushes dynamic bodies it collides with.
    ///
    /// # Returns
    /// The assigned compact slot index (0 .. [`MAX_CC_ENTITIES`]). An entity that already has a
    /// controller keeps the slot it had.
    ///
    /// # Errors
    /// Returns [`Physics3DError::BodyNotFound`] when the entity has no registered rigid body,
    /// [`Physics3DError::InvalidCollider`] when `skin_width` is NaN or negative, and
    /// [`Physics3DError::CharacterControllerLimitReached`] when all [`MAX_CC_ENTITIES`] slots are
    /// taken. Every check runs before the first insert, so a refusal leaves the pool unchanged.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn add_character_controller(
        &mut self,
        entity_index: u32,
        step_height: f32,
        slope_limit: f32,
        skin_width: f32,
        snap_to_ground: f32,
        slide_on_steep_slopes: bool,
        apply_impulses_to_dynamic: bool,
    ) -> Result<u32, Physics3DError> {
        self.require_body(entity_index)?;
        check_cc_skin_width(skin_width)?;
        let slot = match self.cc_slot_indices.get(&entity_index).copied() {
            Some(existing) => existing,
            None => self.take_cc_slot()?,
        };
        // Impulse application to dynamic bodies is handled via
        // `solve_character_collision_impulses` in `character_controller_move`.
        let cc = KinematicCharacterController {
            offset: CharacterLength::Absolute(skin_width),
            slide: slide_on_steep_slopes,
            snap_to_ground: if snap_to_ground > 0.0 {
                Some(CharacterLength::Absolute(snap_to_ground))
            } else {
                None
            },
            max_slope_climb_angle: slope_limit.to_radians(),
            min_slope_slide_angle: slope_limit.to_radians(),
            autostep: if step_height > 0.0 {
                Some(CharacterAutostep {
                    max_height: CharacterLength::Absolute(step_height),
                    min_width: CharacterLength::Absolute(0.1),
                    include_dynamic_bodies: false,
                })
            } else {
                None
            },
            ..KinematicCharacterController::default()
        };
        self.cc_controllers
            .insert(entity_index, (cc, apply_impulses_to_dynamic, 0.0, false));
        self.cc_slot_indices.insert(entity_index, slot);
        Ok(slot)
    }

    /// Says whether the moves of the controller of `entity_index` list what they meet, at
    /// [`Self::character_meets_ptr`]. They do not until asked.
    ///
    /// # Errors
    /// [`Physics3DError::CharacterControllerNotFound`] when the entity has no controller.
    pub fn character_listen(&mut self, entity_index: u32, on: bool) -> Result<(), Physics3DError> {
        let controller = self.cc_controllers.get_mut(&entity_index);
        let missing = Physics3DError::CharacterControllerNotFound { slot: entity_index };
        controller.ok_or(missing)?.3 = on;
        Ok(())
    }

    /// Pointer to this world's list of what a listening move met: a count, then 16 entries.
    pub fn character_meets_ptr(&self) -> *const u32 {
        (&raw const self.character_meets).cast()
    }

    /// Takes a free controller slot: a recycled one first, then the next unused one.
    ///
    /// # Errors
    /// Returns [`Physics3DError::CharacterControllerLimitReached`] when none is left. A refusal
    /// changes nothing.
    fn take_cc_slot(&mut self) -> Result<u32, Physics3DError> {
        if let Some(recycled) = self.cc_free_slots.pop() {
            return Ok(recycled);
        }
        if self.next_cc_slot >= MAX_CC_ENTITIES as u32 {
            return Err(Physics3DError::CharacterControllerLimitReached {
                max: MAX_CC_ENTITIES as u32,
            });
        }
        let slot = self.next_cc_slot;
        self.next_cc_slot += 1;
        Ok(slot)
    }

    /// Number of registered character controllers.
    pub fn character_controller_count(&self) -> usize {
        self.cc_controllers.len()
    }

    /// Writes the not-grounded sentinel into one controller slot.
    /// `base` is `slot * CC_STATE_STRIDE`. The index is bounds-checked.
    fn write_cc_no_hit(&mut self, base: usize) {
        self.cc_state[base] = 0.0;
        self.cc_state[base + 1] = 0.0;
        self.cc_state[base + 2] = 1.0;
        self.cc_state[base + 3] = 0.0;
        self.cc_state[base + 4] = f32::from_bits(u32::MAX);
    }

    /// Writes one grounded contact into a controller slot.
    /// `base` is `slot * CC_STATE_STRIDE`. The index is bounds-checked.
    fn write_cc_hit(&mut self, base: usize, normal: Vector, ground_bits: u32) {
        self.cc_state[base] = 1.0;
        self.cc_state[base + 1] = normal.x;
        self.cc_state[base + 2] = normal.y;
        self.cc_state[base + 3] = normal.z;
        self.cc_state[base + 4] = f32::from_bits(ground_bits);
    }

    /// Moves the character controller for `entity_index` by `(vx, vy, vz) * dt`,
    /// resolving collisions against the scene.
    ///
    /// The resolved translation is applied to the body as a *kinematic
    /// next-position* update via [`RigidBody::set_next_kinematic_position`].
    /// The body must be `KinematicPositionBased` for Rapier to honour the
    /// update; the call is a no-op for other body types (Rapier ignores
    /// `set_next_kinematic_position` on dynamic bodies).
    ///
    /// [`step`] fills the broad phase. A move before the first step sees no colliders.
    ///
    /// The shape and the collision groups are those of the first collider of the body that is not a
    /// sensor. Sensors never stop the character. A character on a kinematic body also moves by the
    /// motion that body had at the last step. A kinematic body that does not come at the character,
    /// still, moving away or sliding along its face, stops it as a static one does and does not drag
    /// it, unless another one near it comes at it. A kinematic body that comes at the side of the
    /// character pushes it, standing or walking, and a static wall stops the push.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    /// * `vx/vy/vz`     — Desired velocity in world space (m/s).
    /// * `dt`           — Simulation time-step (seconds).
    ///
    /// Results are written to [`CC_STATE_BUFFER`] at the slot index assigned
    /// by [`add_character_controller`]. Buffer layout per slot (stride 5):
    /// `[grounded, normal_x, normal_y, normal_z, ground_entity_bits]`
    ///
    /// They describe the ground under the character at the end of the move, with a unit normal out
    /// of it. A move with `vy > 0` is never grounded.
    ///
    /// A listening move also writes what it met, see [`Self::character_listen`].
    pub fn character_controller_move(
        &mut self,
        entity_index: u32,
        vx: f32,
        vy: f32,
        vz: f32,
        dt: f32,
    ) -> Result<(), Physics3DError> {
        let Some(&slot) = self.cc_slot_indices.get(&entity_index) else {
            return Err(Physics3DError::CharacterControllerNotFound { slot: entity_index });
        };
        let base = slot as usize * CC_STATE_STRIDE;

        let handle = self.require_body(entity_index)?;
        let Some(&(cc, apply_impulses, grace, listening)) = self.cc_controllers.get(&entity_index)
        else {
            return Err(Physics3DError::CharacterControllerNotFound { slot: entity_index });
        };
        // A listening move that answers always writes the list: empty until it has met.
        if listening {
            self.character_meets.count = 0;
        }
        let desired = Vector::new(vx * dt, vy * dt, vz * dt);
        let Some(body) = self.rigid_body_set.get(handle) else {
            self.write_cc_no_hit(base);
            return Ok(());
        };
        let position = *body.position();
        // The shape and the groups come from the first solid collider of the body.
        let solid = body.colliders().iter().copied();
        let Some(collider) = solid
            .filter_map(|h| self.collider_set.get(h))
            .find(|c| !c.is_sensor())
        else {
            debug_warn!(
                "character_controller_move: entity {} has no solid collider",
                entity_index
            );
            self.write_cc_no_hit(base);
            return Ok(());
        };
        // The mutable query pipeline borrows the collider set, so the shape is cloned (Arc).
        let shape = collider.shared_shape().clone();
        let own = collider.user_data as u32;

        // Only what is solid for the character: not its own body, no sensor, and its groups.
        let filter = QueryFilter::default()
            .exclude_rigid_body(handle)
            .exclude_sensors()
            .groups(collider.collision_groups());
        // How far Rapier looks for `grounded`: the skin and 0.05 more.
        let reach = length(cc.offset) + 0.05;

        let all = self.broad_phase.as_query_pipeline(
            self.narrow_phase.query_dispatcher(),
            &self.rigid_body_set,
            &self.collider_set,
            filter,
        );
        let hull: &dyn Shape = shape.as_ref();
        let sweep = (hull, dt);
        // A move up follows no fall: a jump leaves the platform.
        let follow = if vy > 0.0 { 0.0 } else { dt };
        let start = ground_under(&all, hull, &position, reach, follow);
        // A kinematic ground carries the character by its motion at the last step.
        let carrier = start.as_ref().and_then(|ground| {
            let platform = ground.body?;
            let body = self.rigid_body_set.get(platform)?;
            body.is_kinematic()
                .then(|| (platform, body.velocity_at_point(ground.point) * dt))
        });
        // For the casts that only move the character: no auto-step, and no snap to cancel a jump.
        let bare = KinematicCharacterController {
            autostep: None,
            snap_to_ground: None,
            slide: true,
            ..cc
        };
        let mut queries = all;
        let mut from = position;
        // What is near enough for this move: Rapier looks `reach` around the character, which
        // goes as far as the move and climbs a step.
        let step = cc.autostep.map_or(0.0, |a| length(a.max_height));
        // `max` drops a NaN move: parry panics on a NaN margin.
        let margin = reach + step + desired.length().max(0.0);
        // Rapier's queries see no body on a kinematic ground, where it would strip the skin nudge
        // and add a part of that motion, nor by kinematic bodies that do not come at the character,
        // where it would drag it along, or leave it stuck against a still one.
        let inv_dt = self.integration_params.inv_dt();
        let hidden = carrier.is_some() || none_comes(&all, hull, &position, margin, inv_dt);
        if hidden {
            queries.bodies = &self.no_bodies;
        }
        if carrier.is_some() {
            // The whole motion of the ground is added after the own move. A platform that sped up
            // ends the step inside the character: Rapier pushes a move of zero out, so that one
            // goes first.
            let zero = (&position, Vector::ZERO);
            from.translation += move_cast(&bare, &queries, sweep, zero, &mut |_| {});
        }

        // Collect collisions for optional impulse application.
        let own_move = |legs: [Option<Vector>; 2]| {
            let mut collisions: Vec<CharacterCollision> = Vec::new();
            let mut cc = cc;
            loop {
                let mut moved = from.translation - position.translation;
                for leg in legs.into_iter().flatten() {
                    let mut at = position;
                    at.translation += moved;
                    let hit = &mut |c| collisions.push(c);
                    moved += move_cast(&cc, &queries, sweep, (&at, leg), hit);
                }
                // Without bodies, the auto-step cannot tell a dynamic one: do not step then.
                let dynamic = |c: &CharacterCollision| {
                    let parent = self.collider_set.get(c.handle).and_then(Collider::parent);
                    parent
                        .and_then(|h| self.rigid_body_set.get(h))
                        .is_some_and(RigidBody::is_dynamic)
                };
                if !hidden || cc.autostep.is_none() || !collisions.iter().any(dynamic) {
                    return (moved, collisions);
                }
                cc.autostep = None;
                collisions.clear();
            }
        };
        // With a fall speed, the cast hits the floor before a step and the climb is lost. On a
        // platform, the fall is cast after the walk: together, a flat floor can stop both.
        let level = Vector::new(desired.x, 0.0, desired.z);
        let fall = carrier.is_some() && vy < 0.0 && level != Vector::ZERO;
        let whole = match fall {
            true => [Some(level), Some(desired - level)],
            false => [Some(desired), None],
        };
        // The level move is kept only if it raised the character, or did a moment ago:
        // Rapier climbs a rounded edge in bursts. A character that only pushes falls.
        let footed = start.is_some() || grace > 0.0;
        let climb = (footed && vy < 0.0 && step_ahead(&all, &cc, hull, &position, level))
            .then(|| own_move([Some(level), None]))
            .map(|(moved, hits)| {
                let spent = grace - dt;
                // Above the skin nudge of a cast: a slow climb rises very little at each move.
                let rose = moved.y > 2.0 * cc.normal_nudge_factor;
                let left = if rose { CLIMB_GRACE } else { spent };
                (moved, hits, left)
            })
            .filter(|(_, _, left)| *left > 0.0);
        let (mut translation, mut collisions, left) = climb.unwrap_or_else(|| {
            let (moved, hits) = own_move(whole);
            (moved, hits, 0.0)
        });

        // A platform that fell leaves one frame of its fall under the hero: the snap closes it, if
        // it reaches that far. It comes after the own move, and leaves a move up alone. It leaves a
        // hero at a step too: held at the edge between two bursts of a climb, it would be pulled back.
        let fell = carrier.is_some_and(|(_, carry)| carry.y < 0.0);
        let own_rise = translation.y - (from.translation.y - position.translation.y);
        let rises = own_rise > 2.0 * cc.normal_nudge_factor;
        let at_step = || step_ahead(&all, &cc, hull, &position, level);
        if let Some(snap) = cc.snap_to_ground.filter(|_| fell && !rises && !at_step()) {
            let options = ShapeCastOptions {
                target_distance: length(cc.offset),
                stop_at_penetration: false,
                max_time_of_impact: length(snap),
                compute_impact_geometry_on_penetration: true,
            };
            let mut at = position;
            at.translation += translation;
            let under = queries.cast_shape(&at, -Vector::Y, hull, options);
            translation.y -= under.map_or(0.0, |(_, hit)| hit.time_of_impact);
        }

        // The carry is a second cast that ignores the platform: a wall still stops it.
        let mut rise = 0.0;
        // The hits of its own move: only those push dynamic bodies.
        let pushing = collisions.len();
        if let Some((platform, carry)) = carrier.filter(|(_, carry)| *carry != Vector::ZERO) {
            let others = |_, c: &Collider| c.parent() != Some(platform);
            let carried = QueryPipeline {
                filter: filter.predicate(&others),
                ..queries
            };
            let mut from = position;
            from.translation += translation;
            translation += move_cast(&bare, &carried, sweep, (&from, carry), &mut |c| {
                if listening {
                    collisions.push(c);
                }
            });
            rise = carry.y.max(0.0);
        }

        // Rapier has pushed a move of zero already.
        let mut comers = Vec::new();
        if !hidden && desired != Vector::ZERO {
            let moves = (&mut translation, &mut collisions);
            comers = self.push_by_comers(&all, &bare, sweep, &position, margin, moves);
        }

        // The platform moves at the step: a rising one is that much farther until then.
        let mut end = position;
        end.translation += translation;
        let ground = if vy > 0.0 {
            None
        } else {
            ground_under(&all, hull, &end, reach + rise, 0.0)
        };

        // Only the hits of the casts that are kept: a trial thrown away met nothing.
        if listening {
            let lookout = Lookout {
                queries: all,
                entities: &self.handle_to_entity,
                shape: hull,
                own,
                skin: length(cc.offset),
            };
            let under = ground.as_ref().map(|g| (g.collider, g.normal));
            lookout.list(
                &mut self.character_meets,
                [&position, &end],
                &collisions,
                &comers,
                under,
            );
        }
        collisions.truncate(pushing);

        // Apply impulses to dynamic bodies if requested.
        if apply_impulses && !collisions.is_empty() {
            // character_mass: use 1.0 as a sensible default (mass not stored per-CC).
            let mut queries = self.broad_phase.as_query_pipeline_mut(
                self.narrow_phase.query_dispatcher(),
                &mut self.rigid_body_set,
                &mut self.collider_set,
                filter,
            );
            cc.solve_character_collision_impulses(
                dt,
                &mut queries,
                shape.as_ref(),
                1.0,
                &collisions,
            );
        }

        // Write the resolved position back as a kinematic interpolation target.
        let Some(body_mut) = self.rigid_body_set.get_mut(handle) else {
            self.write_cc_no_hit(base);
            return Ok(());
        };
        body_mut.set_next_kinematic_position(end);
        if let Some(controller) = self.cc_controllers.get_mut(&entity_index) {
            controller.2 = left;
        }

        match ground {
            Some(ground) => {
                // A collider of the world, with no body, keeps `GROUND_ENTITY_STATIC`.
                let entity = ground.body.and_then(|h| self.handle_to_entity.get(&h));
                let bits = entity.copied().unwrap_or(GROUND_ENTITY_STATIC);
                self.write_cc_hit(base, ground.normal, bits);
            }
            None => self.write_cc_no_hit(base),
        }
        Ok(())
    }

    /// Rapier pushes a character only for a move of zero or after a hit. So each kinematic body
    /// that comes at its side, and would be inside it after its next step, pushes it here.
    /// Adds to `translation` what the character at `position` moves, and to `hits` what stops a
    /// push. Returns each collider that pushes, with its normal toward the character.
    fn push_by_comers(
        &self,
        queries: &QueryPipeline,
        cc: &KinematicCharacterController,
        (shape, dt): (&dyn Shape, f32),
        position: &Pose,
        margin: f32,
        (translation, hits): (&mut Vector, &mut Vec<CharacterCollision>),
    ) -> Vec<(ColliderHandle, Vector)> {
        let mut comers = Vec::new();
        let inv_dt = self.integration_params.inv_dt();
        let skin = length(cc.offset);
        let mut at = *position;
        at.translation += *translation;
        let area = shape.compute_aabb(&at).loosened(margin);
        for (handle, collider) in queries.intersect_aabb_conservative(area) {
            let body = collider.parent().and_then(|h| queries.bodies.get(h));
            let Some(body) = body.filter(|body| body.is_kinematic()) else {
                continue;
            };
            let to = collider.position();
            let found = rapier3d::parry::query::contact(to, collider.shape(), &at, shape, margin);
            // An unsupported pair of shapes gives no contact: it does not push.
            let Ok(Some(near)) = found else {
                continue;
            };
            let speed = body.velocity_at_point(near.point1).dot(near.normal1);
            // To the skin of the place the body will have, not flush: that is the gap the casts
            // keep, and a character closer than it can be held by its next cast.
            let push = skin + speed * dt - near.dist;
            if near.normal1.y.abs() > SIDE || speed <= still_speed(body, inv_dt) || push <= skin {
                continue;
            }
            let mut way = near.normal1 * push;
            // Never down: the cast would stop on the floor under the feet, and lose the push. On
            // the level, far enough to go `push` along the normal, and a thousandth of it up.
            if way.y < 1.0e-3 * push {
                let level = Vector::new(way.x, 0.0, way.z);
                way = level * (push * push / level.length_squared()) + Vector::Y * (1.0e-3 * push);
            }
            // Without the body that pushes: a static wall stops the character. Without the
            // bodies: Rapier would take it along with another one.
            let others = |_, c: &Collider| c.parent() != collider.parent();
            let rest = QueryPipeline {
                filter: queries.filter.predicate(&others),
                bodies: &self.no_bodies,
                ..*queries
            };
            let moved = move_cast(cc, &rest, (shape, dt), (&at, way), &mut |c| hits.push(c));
            // Each move is added as it is: a difference of places would round it.
            *translation += moved;
            at.translation += moved;
            comers.push((handle, near.normal1));
        }
        comers
    }

    /// Removes the registered character controller for `entity_index` and frees its slot.
    ///
    /// # Arguments
    /// * `entity_index` — ECS entity slot index.
    ///
    /// # Errors
    /// Returns [`Physics3DError::CharacterControllerNotFound`] when no controller is registered
    /// for the entity. A refusal changes nothing.
    pub fn remove_character_controller(&mut self, entity_index: u32) -> Result<(), Physics3DError> {
        let Some(slot) = self.cc_slot_indices.remove(&entity_index) else {
            return Err(Physics3DError::CharacterControllerNotFound { slot: entity_index });
        };
        self.cc_controllers.remove(&entity_index);
        self.cc_free_slots.push(slot);
        Ok(())
    }
}
