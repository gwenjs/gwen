//! `physics_move_character`: the colliders of one kinematic body, cast as one through the world.

use super::queries::CHUNK_SLOT_BIT;
use super::*;
use rapier2d::parry::query::details::ShapeCastOptions;

/// The surfaces one slide can turn on, and the overlaps one move gets out of.
const TURNS: usize = 4;
/// The numbers of the query buffer, in order. The last four are never negative.
const FIELDS: [&str; 6] = ["dx", "dy", "dt", "slope_limit", "step_height", "snap"];

/// What a cast met, the part of the way that is free, and where the hero stands at its gap.
struct Hit<'a> {
    collider: &'a Collider,
    free: f32,
    normal: Vector,
    point: Vector,
    end: Vector,
}

/// Where a slide ends, and the ground of a fall or the wall of a walk with the way left across.
type Slide<'a> = (Vector, Option<(Hit<'a>, Vector)>);

struct Hero<'a> {
    world: &'a PhysicsWorld,
    body: &'a RigidBody,
    up: Vector,
    feet: f32,
    gap: f32,
    /// The cosine of the steepest ground.
    limit: f32,
    step: f32,
}

impl<'a> Hero<'a> {
    /// The solid colliders of the body, placed with the body at `at`.
    fn shapes(&self, at: Vector) -> impl Iterator<Item = (&'a Collider, Pose)> {
        let body = Pose::new(at, self.body.rotation().angle());
        let set = &self.world.collider_set;
        let own = self.body.colliders().iter().filter_map(|&own| set.get(own));
        own.filter(|own| !own.is_sensor() && own.is_enabled())
            .filter_map(move |own| Some((own, body * *own.position_wrt_parent()?)))
    }

    fn body_of(&self, collider: &Collider) -> Option<&'a RigidBody> {
        self.world.rigid_body_set.get(collider.parent()?)
    }

    /// Queries what is solid for the collider `own` of the hero.
    fn among<T>(&self, own: &Collider, query: impl FnOnce(QueryPipeline<'_>) -> T) -> T {
        // A body disabled since the last step is still in the broad phase.
        let on = |_: ColliderHandle, other: &Collider| {
            !other.is_sensor()
                && other.parent() != own.parent()
                && other.is_enabled()
                && self.body_of(other).is_none_or(RigidBody::is_enabled)
        };
        let filter = QueryFilter::new().groups(own.collision_groups());
        query(self.world.query_pipeline(filter.predicate(&on)))
    }

    /// The first thing the hero meets from `at` along `delta`.
    fn cast(&self, at: Vector, delta: Vector) -> Option<Hit<'a>> {
        let dispatcher = self.world.narrow_phase.query_dispatcher();
        let shapes = self.shapes(at).filter_map(|(own, mut pose)| {
            let options = ShapeCastOptions {
                max_time_of_impact: 1.0,
                // A little nearer than the gap: a cast along a surface the hero rests on is free.
                target_distance: self.gap * 0.925,
                stop_at_penetration: false,
                compute_impact_geometry_on_penetration: true,
            };
            let (handle, hit) = self.among(own, |world| {
                world.cast_shape(&pose, delta, own.shape(), options)
            })?;
            let collider = self.world.collider_set.get(handle)?;
            // A contact where the cast stops: truer than the cast's own normal and point.
            pose.translation += delta * hit.time_of_impact;
            let (met, between) = (collider.shape(), collider.position().inv_mul(&pose));
            let contact = dispatcher.contact(&between, met, own.shape(), 2.0 * self.gap);
            let contact = contact.ok().flatten()?;
            let normal = collider.position().rotation * contact.normal1;
            // Back along `up` on a ground, so that a slope never takes the hero across.
            let along = normal.dot(self.up);
            let off = (along >= self.limit).then(|| self.up / along);
            let back = off.unwrap_or(normal) * (self.gap - contact.dist.max(0.0));
            Some(Hit {
                collider,
                free: hit.time_of_impact,
                normal,
                point: collider.position() * contact.point1,
                end: at + delta * hit.time_of_impact + back,
            })
        });
        shapes.min_by(|a, b| a.free.total_cmp(&b.free))
    }

    /// The normal of the ground a hit is, `None` for a wall. `edge`: a step edge counts too.
    fn ground(&self, at: Vector, hit: &Hit<'_>, edge: bool) -> Option<Vector> {
        let rise = hit.normal.dot(self.up);
        if rise >= self.limit {
            return Some(hit.normal);
        }
        let height = (hit.point - at).dot(self.up) - self.feet;
        if !edge || rise <= 0.05 || height > self.step + self.gap {
            return None;
        }
        let into = (self.up * rise - hit.normal).normalize_or_zero();
        let ray = Ray::new(hit.point + (into + self.up * 2.0) * self.gap, -self.up);
        let (shape, pose) = (hit.collider.shape(), hit.collider.position());
        let top = shape.cast_ray_and_get_normal(pose, &ray, 4.0 * self.gap, true)?;
        (top.time_of_impact > 0.0 && top.normal.dot(self.up) >= self.limit).then_some(top.normal)
    }

    /// A walk follows a ground and stops at a wall. Any other move stops on a ground.
    fn slide(&self, mut at: Vector, mut delta: Vector, walk: bool) -> Slide<'a> {
        for _ in 0..TURNS {
            if delta == Vector::ZERO {
                break;
            }
            let Some(hit) = self.cast(at, delta) else {
                return (at + delta, None);
            };
            at = hit.end;
            let rest = delta * (1.0 - hit.free);
            let across = rest - self.up * rest.dot(self.up);
            delta = match (walk, self.ground(at, &hit, !walk)) {
                (false, Some(ground)) => return (at, Some((hit, ground))),
                // The same speed across: only the slope sets the height.
                (true, Some(g)) => across - self.up * (across.dot(g) / g.dot(self.up)),
                (true, None) if hit.normal.dot(self.up) > -0.01 => {
                    return (at, Some((hit, across)))
                }
                _ => rest - hit.normal * rest.dot(hit.normal),
            };
        }
        (at, None)
    }

    /// Falls at most `reach` from `at`.
    fn under(&self, at: Vector, reach: f32) -> Slide<'a> {
        self.slide(at, self.up * -reach, false)
    }

    /// Up, over and down: where the step that blocks a walk leaves a hero that stood on it.
    fn climb(&self, at: Vector, (step, across): &(Hit<'a>, Vector), stood: bool) -> Option<Vector> {
        (stood || self.ground(at, step, true).is_some()).then_some(())?;
        let free = |from, way| self.cast(from, way).map_or(1.0, |hit| hit.free);
        let up = self.up * self.step;
        let lift = up * free(at, up);
        let over = *across * free(at + lift, *across);
        let land = self.cast(at + lift + over, -lift - self.up * self.gap)?;
        // There was room to go over it: a low ceiling leaves the hero where it was.
        let height = (land.point - at).dot(self.up) - self.feet;
        let body = self.body_of(land.collider);
        let taken = height <= lift.dot(self.up) + self.gap
            && over.length() > self.gap * 0.01
            && !body.is_some_and(RigidBody::is_dynamic);
        (taken && self.ground(at, &land, true).is_some()).then_some(land.end)
    }

    /// Out of what the hero is in.
    fn get_out(&self, mut at: Vector) -> Vector {
        let dispatcher = self.world.narrow_phase.query_dispatcher();
        for _ in 0..TURNS {
            let (mut depth, mut out) = (0.0, Vector::ZERO);
            for (own, pose) in self.shapes(at) {
                self.among(own, |world| {
                    for (_, other) in world.intersect_shape(pose, own.shape()) {
                        let between = pose.inv_mul(other.position());
                        let met = dispatcher.contact(&between, own.shape(), other.shape(), 0.0);
                        if let Some(met) = met.ok().flatten().filter(|met| met.dist < depth) {
                            (depth, out) = (met.dist, pose.rotation * -met.normal1);
                        }
                    }
                });
            }
            if depth == 0.0 {
                break;
            }
            at += out * (self.gap - depth);
        }
        at
    }
}

impl PhysicsWorld {
    /// The 6 words of `physics_move_character`, and where a kinematic body goes next.
    pub(crate) fn move_character(
        &self,
        slot: u32,
        start: Vector,
        numbers: [f32; 6],
    ) -> Result<([u32; 6], Option<Vector>), Physics2DError> {
        for (index, (field, value)) in FIELDS.into_iter().zip(numbers).enumerate() {
            let refused = !value.is_finite() || value.abs() > MAX_WORLD_EXTENT;
            if refused || (index > 1 && value < 0.0) {
                return Err(Physics2DError::InvalidQuery { field, value });
            }
        }
        // `dt` is for the carry of a platform, which the move does not do yet.
        let [dx, dy, _, slope_limit, step, snap] = numbers;
        let body = self.entity_to_body.get(&slot);
        let body = body.and_then(|&handle| self.rigid_body_set.get(handle));
        let body = body.ok_or(Physics2DError::BodyNotFound { slot })?;
        if !body.is_kinematic() {
            return Ok(([0, COLLIDER_ID_ABSENT, 0, 0, 0, 0], None));
        }
        // Against the sign of `gravity.y`, +Y at zero, as the one-way platforms.
        let up = Vector::Y * if self.gravity.y > 0.0 { -1.0 } else { 1.0 };
        let mut hero = Hero {
            world: self,
            body,
            up,
            feet: 0.0,
            gap: 0.0,
            limit: (slope_limit.min(1.55) + 1.0e-3).cos(),
            step,
        };
        let bounds = hero
            .shapes(start)
            .map(|(own, pose)| own.shape().compute_aabb(&pose));
        let Some(bounds) = bounds.reduce(|a, b| a.merged(&b)) else {
            let collider_id = COLLIDER_ID_ABSENT;
            return Err(Physics2DError::ColliderNotFound { slot, collider_id });
        };
        let size = bounds.extents().max_element();
        hero.feet = bounds.mins.dot(up).min(bounds.maxs.dot(up)) - start.dot(up);
        hero.gap = size * 0.01;
        let from = start + (hero.get_out(start) - start).clamp_length_max(size);
        let stood = hero.under(from, 2.0 * hero.gap).1.is_some();
        let rise = dy * up.y;
        let (mut at, blocked) = hero.slide(from, Vector::new(dx, 0.0), true);
        if let Some(blocked) = blocked.filter(|_| rise <= 0.0) {
            at = hero.climb(at, &blocked, stood).unwrap_or(at);
        }
        at = hero.slide(at, up * rise, false).0;
        // Down onto the ground: a snap, or back from a walk up the edge of a step.
        let (down, met) = hero.under(at, snap.max((at - start).dot(up)));
        if stood && rise <= 0.0 && met.is_some() {
            at = down;
        }
        let ground = hero.under(at, 2.0 * hero.gap).1.filter(|_| rise <= 0.0);
        let (entity, normal) = ground
            .as_ref()
            .map_or((COLLIDER_ID_ABSENT, Vector::ZERO), |(hit, normal)| {
                (unpack_collider_user_data(hit.collider.user_data).0, *normal)
            });
        let chunk = entity & CHUNK_SLOT_BIT != 0;
        let slot = if chunk { COLLIDER_ID_ABSENT } else { entity };
        let numbers = [normal.x, normal.y, at.x - start.x, at.y - start.y];
        let [nx, ny, mx, my] = numbers.map(f32::to_bits);
        let grounded = u32::from(ground.is_some());
        Ok(([grounded, slot, nx, ny, mx, my], Some(at)))
    }
}
