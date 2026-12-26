//! `physics_move_character`: the colliders of one kinematic body, cast as one through the world.

use super::queries::CHUNK_SLOT_BIT;
use super::*;
use rapier2d::parry::query::details::ShapeCastOptions;

/// The surfaces one slide can turn on.
const TURNS: usize = 4;
/// The numbers of the query buffer, in order. The last five are never negative.
#[rustfmt::skip]
const FIELDS: [&str; 7] = ["dx", "dy", "dt", "slope_limit", "step_height", "snap", "was_grounded"];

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
    angle: f32,
    up: Vector,
    /// The height of the lowest point of its shapes, from the body.
    feet: f32,
    gap: f32,
    /// The cosine of the steepest ground.
    limit: f32,
    step: f32,
    /// It was grounded and does not go up: the corner of a step holds it.
    held: bool,
    /// The share of the gap at which a cast stops.
    near: f32,
}

impl<'a> Hero<'a> {
    /// The solid colliders of the body, placed with the body at `at`.
    fn shapes(&self, at: Vector) -> impl Iterator<Item = (&'a Collider, Pose)> {
        let body = Pose::new(at, self.angle);
        let set = &self.world.collider_set;
        let own = self.body.colliders().iter().filter_map(|&own| set.get(own));
        own.filter(|own| !own.is_sensor() && own.is_enabled())
            .filter_map(move |own| Some((own, body * *own.position_wrt_parent()?)))
    }

    fn body_of(&self, collider: &Collider) -> Option<&'a RigidBody> {
        self.world.rigid_body_set.get(collider.parent()?)
    }

    /// The first thing the hero meets from `at` along `delta`.
    fn cast(&self, at: Vector, delta: Vector) -> Option<Hit<'a>> {
        let dispatcher = self.world.narrow_phase.query_dispatcher();
        let mut first: Option<Hit<'a>> = None;
        for (own, mut pose) in self.shapes(at) {
            // Solid for `own`. A body disabled since the last step is still in the broad phase.
            let on = |_: ColliderHandle, other: &Collider| {
                !other.is_sensor()
                    && other.parent() != own.parent()
                    && other.is_enabled()
                    && self.body_of(other).is_none_or(RigidBody::is_enabled)
            };
            let filter = QueryFilter::new().groups(own.collision_groups());
            let options = ShapeCastOptions {
                max_time_of_impact: 1.0,
                // A little nearer than the gap: a cast along a surface the hero rests on is free.
                target_distance: self.gap * self.near,
                stop_at_penetration: false,
                compute_impact_geometry_on_penetration: true,
            };
            let world = self.world.query_pipeline(filter.predicate(&on));
            let met = world.cast_shape(&pose, delta, own.shape(), options);
            let Some((handle, hit)) = met else { continue };
            let nearer = first
                .as_ref()
                .is_none_or(|first| hit.time_of_impact < first.free);
            let Some(collider) = self.world.collider_set.get(handle).filter(|_| nearer) else {
                continue;
            };
            // A contact where the cast stops: truer than the cast's own normal and point.
            pose.translation += delta * hit.time_of_impact;
            let (met, between) = (collider.shape(), collider.position().inv_mul(&pose));
            let contact = dispatcher.contact(&between, met, own.shape(), 2.0 * self.gap);
            let Ok(Some(contact)) = contact else { continue };
            let normal = collider.position().rotation * contact.normal1;
            // Back along `up` on a ground, so that a slope never takes the hero across.
            let along = normal.dot(self.up);
            let off = (along >= self.limit).then(|| self.up / along);
            let back = off.unwrap_or(normal) * (self.gap - contact.dist.max(0.0));
            first = Some(Hit {
                collider,
                free: hit.time_of_impact,
                normal,
                point: collider.position() * contact.point1,
                end: at + delta * hit.time_of_impact + back,
            });
        }
        first
    }

    /// The normal of the ground a hit is, `None` for a wall. `edge`: the corner of a step counts
    /// too, when it holds the hero and is at most a step above its feet.
    fn ground(&self, at: Vector, hit: &Hit<'_>, edge: bool) -> Option<Vector> {
        let rise = hit.normal.dot(self.up);
        if rise >= self.limit {
            return Some(hit.normal);
        }
        let height = (hit.point - at).dot(self.up) - self.feet;
        if !(edge && self.held) || rise <= 0.05 || height > self.step + self.gap {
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

    /// Up, over and down: where the step that blocks a walk with `across` left leaves the hero.
    fn climb(&self, at: Vector, across: Vector) -> Option<Vector> {
        let free = |from, way| self.cast(from, way).map_or(1.0, |hit| hit.free);
        let up = self.up * self.step;
        // Parry's casts err near a flush face: lift a gap back from it, then reach two gaps over.
        let dir = across.normalize_or_zero();
        let lift = up * free(at - dir * self.gap, up);
        let over = dir * across.length().max(2.0 * self.gap);
        let over = over * free(at + lift, over);
        let land = self.cast(at + lift + over, -lift - self.up * self.gap)?;
        // There was room to go over it: a low ceiling leaves the hero where it was.
        let height = (land.point - at).dot(self.up) - self.feet;
        let body = self.body_of(land.collider);
        let taken = height <= lift.dot(self.up) + self.gap
            && over.length() > self.gap * 0.01
            && !body.is_some_and(RigidBody::is_dynamic);
        // Not pushed back along the corner: the next fall has to meet it again.
        let end = at + lift + over + (-lift - self.up * self.gap) * land.free;
        (taken && self.ground(at, &land, true).is_some()).then_some(end)
    }
}

impl PhysicsWorld {
    /// The 6 words of `physics_move_character`, and where a kinematic body goes next.
    pub(crate) fn move_character(
        &self,
        slot: u32,
        (x, y, angle): (f32, f32, f32),
        numbers: [f32; 7],
    ) -> Result<([u32; 6], Option<Vector>), Physics2DError> {
        for (index, &value) in numbers.iter().enumerate() {
            let refused = !value.is_finite() || value.abs() > MAX_WORLD_EXTENT;
            if refused || (index > 1 && value < 0.0) {
                let field = FIELDS[index];
                return Err(Physics2DError::InvalidQuery { field, value });
            }
        }
        // `dt` is for the carry of a platform, which the move does not do yet.
        let [dx, dy, _, slope_limit, step, snap, was_grounded] = numbers;
        let body = self.entity_to_body.get(&slot);
        let body = body.and_then(|&handle| self.rigid_body_set.get(handle));
        let body = body.ok_or(Physics2DError::BodyNotFound { slot })?;
        if !body.is_kinematic() {
            return Ok(([0, COLLIDER_ID_ABSENT, 0, 0, 0, 0], None));
        }
        let start = Vector::new(x, y);
        // Against the sign of `gravity.y`, +Y at zero, as the one-way platforms.
        let up = Vector::Y * if self.gravity.y > 0.0 { -1.0 } else { 1.0 };
        let mut hero = Hero {
            world: self,
            body,
            angle,
            up,
            feet: 0.0,
            gap: 0.0,
            limit: (slope_limit.min(1.55) + 1.0e-3).cos(),
            step,
            held: was_grounded == 1.0 && dy * up.y <= 0.0,
            near: 0.925,
        };
        let mut bounds = Aabb::new_invalid();
        for (own, pose) in hero.shapes(start) {
            bounds.merge(&own.shape().compute_aabb(&pose));
        }
        if bounds.mins.x > bounds.maxs.x {
            let collider_id = COLLIDER_ID_ABSENT;
            return Err(Physics2DError::ColliderNotFound { slot, collider_id });
        };
        let size = bounds.extents().max_element();
        hero.feet = bounds.mins.dot(up).min(bounds.maxs.dot(up)) - start.dot(up);
        hero.gap = size * 0.01;
        // A probe reaches past the gap: it meets the corner that the hero rests against.
        let probe = Hero { near: 1.05, ..hero };
        let stood = probe.under(start, 2.0 * hero.gap).1.is_some();
        let rise = dy * up.y;
        let (mut at, blocked) = hero.slide(start, Vector::new(dx, 0.0), true);
        if let Some((_, across)) = blocked.filter(|_| stood && rise <= 0.0) {
            at = hero.climb(at, across).unwrap_or(at);
        }
        at = hero.slide(at, up * rise, false).0;
        // Down onto the ground: a snap, or back from a walk up the edge of a step.
        let (down, met) = hero.under(at, snap.max((at - start).dot(up)));
        if stood && rise <= 0.0 && met.is_some() {
            at = down;
        }
        let ground = probe.under(at, 2.0 * hero.gap).1.filter(|_| rise <= 0.0);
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
