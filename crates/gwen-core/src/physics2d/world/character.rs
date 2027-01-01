//! `physics_move_character`: the colliders of one kinematic body, cast as one through the world.

use super::character_meets::{Meets, Met};
use super::queries::CHUNK_SLOT_BIT;
use super::step::holds;
use super::*;
use rapier2d::parry::query::details::ShapeCastOptions;

/// The surfaces one slide can turn on, and the bodies one move is pushed by.
pub(super) const TURNS: usize = 4;
/// In gaps. A body this near is against the hero: listed `touched` 1.
const TOUCH: f32 = 1.25;
/// In gaps. A body this near at the end of the move stays listed: over 12, under 16.
const NEAR: f32 = 13.0;
/// The numbers of the query buffer, in order. The last five are never negative.
#[rustfmt::skip]
const FIELDS: [&str; 7] = ["dx", "dy", "dt", "slope_limit", "step_height", "snap", "was_grounded"];

/// What a cast met, the part of the way that is free, and where the hero stands at its gap.
struct Hit<'a> {
    collider: &'a Collider,
    /// The collider of the hero that met it.
    own: &'a Collider,
    free: f32,
    normal: Vector,
    point: Vector,
    end: Vector,
}

impl<'a> Hit<'a> {
    fn met(&self) -> Met<'a> {
        let (other, own) = (self.collider, self.own);
        let (normal, point) = (self.normal, self.point);
        Met {
            other,
            own,
            normal,
            point,
        }
    }
}

/// Where a slide ends, and the ground of a fall or the wall of a walk with the way left across.
type Slide<'a> = (Vector, Option<(Hit<'a>, Vector)>);

pub(super) struct Hero<'a> {
    pub(super) world: &'a PhysicsWorld,
    body: &'a RigidBody,
    angle: f32,
    up: Vector,
    /// The height of the lowest point of its shapes, from the body.
    feet: f32,
    /// The centre of its shapes, from the body.
    pub(super) mid: Vector,
    pub(super) gap: f32,
    /// The cosine of the steepest ground.
    limit: f32,
    step: f32,
    /// It was grounded and does not go up: the corner of a step holds it.
    held: bool,
    /// A body the casts do not see: its own, or the platform that carries it.
    pub(super) skip: Option<RigidBodyHandle>,
    pub(super) dt: f32,
    /// The platform that carries it, with gravity: it never pushes.
    pub(super) platform: Option<RigidBodyHandle>,
    /// The casts meet a one-way collider from any side.
    any_side: bool,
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

    pub(super) fn body_of(&self, collider: &Collider) -> Option<&'a RigidBody> {
        self.world.rigid_body_set.get(collider.parent()?)
    }

    /// `other` is solid for `own`. A body disabled since the last step is still in the broad
    /// phase.
    fn solid(&self, own: &Collider, other: &Collider) -> bool {
        !other.is_sensor()
            && other.parent() != own.parent()
            && other.is_enabled()
            && self.body_of(other).is_none_or(RigidBody::is_enabled)
    }

    /// Each solid, not one-way collider within `reach` of the hero at `at`, with its part there.
    pub(super) fn around(
        &self,
        at: Vector,
        reach: f32,
        each: &mut dyn FnMut(&'a Collider, &'a Collider, Pose),
    ) {
        for (own, pose) in self.shapes(at) {
            let area = own.shape().compute_aabb(&pose).loosened(reach);
            // The tree alone: a query of the pipeline costs far more code.
            let tree = self.world.query_pipeline(QueryFilter::new()).bvh;
            for leaf in tree.intersect_aabb(&area) {
                let Some((other, handle)) = self.world.collider_set.get_unknown_gen(leaf) else {
                    continue;
                };
                if self.solid(own, other)
                    && own.collision_groups().test(other.collision_groups())
                    && !self.world.one_way_colliders.contains(&handle)
                {
                    each(other, own, pose);
                }
            }
        }
    }

    /// The normal, the point and the distance of `other` when it is within `reach` of `own`.
    pub(super) fn apart(
        &self,
        other: &Collider,
        own: &Collider,
        pose: Pose,
        reach: f32,
    ) -> Option<(Vector, Vector, f32)> {
        let dispatcher = self.world.narrow_phase.query_dispatcher();
        let mut between = other.position().inv_mul(&pose);
        // Parry's normal can be noise when the shapes just touch: asked from a hair out.
        between.translation += between.translation.normalize_or_zero() * (0.1 * self.gap);
        let contact = dispatcher.contact(&between, other.shape(), own.shape(), reach);
        let found = contact.ok().flatten().filter(|found| found.dist <= reach)?;
        let normal = other.position().rotation * found.normal1;
        Some((normal, other.position() * found.point1, found.dist))
    }

    /// Lists the colliders `around` the hero at `at`.
    fn near(&self, at: Vector, reach: f32, touched: bool, meets: &mut Meets) {
        self.around(at, reach, &mut |other, own, pose| {
            if let Some((normal, point, _)) = self.apart(other, own, pose, reach) {
                let met = Met {
                    other,
                    own,
                    normal,
                    point,
                };
                meets.add(self.world, met, touched);
            }
        });
    }

    /// A walk `across`, up the step that blocks it when it `climbs`, then a move of `rise`.
    pub(super) fn go(
        &self,
        from: Vector,
        across: Vector,
        rise: Vector,
        climbs: bool,
        mut meets: Option<&mut Meets>,
    ) -> Vector {
        let (mut at, blocked) = self.slide(from, across, true, meets.as_deref_mut());
        if let Some((_, across)) = blocked.filter(|_| climbs) {
            // What a climb not taken hit is not met.
            let listed = meets.as_ref().map(|meets| meets.mark());
            match self.climb(at, across, meets.as_deref_mut()) {
                Some(over) => at = over,
                None => {
                    if let (Some(meets), Some(listed)) = (meets.as_deref_mut(), listed) {
                        meets.cut(listed);
                    }
                }
            }
        }
        self.slide(at, rise, false, meets).0
    }

    /// A cast of the move met `hit`: lists it, and what is against the hero where it stops.
    fn stop(&self, hit: &Hit<'_>, meets: Option<&mut Meets>) {
        let Some(meets) = meets else {
            return;
        };
        meets.group();
        meets.add(self.world, hit.met(), true);
        self.near(hit.end, TOUCH * self.gap, true, meets);
    }

    /// A one-way collider stops the move from `at` along `delta` when no shape of the hero is
    /// inside it and `own`, at `pose`, comes down on its holding side.
    fn lands(
        &self,
        at: Vector,
        (own, pose): (&Collider, &Pose),
        delta: Vector,
        other: &Collider,
        options: ShapeCastOptions,
    ) -> bool {
        let dispatcher = self.world.narrow_phase.query_dispatcher();
        let (met, place) = (other.shape(), other.position());
        // By the contact: the intersection test of a long box says yes to a capsule a gap over it.
        for (own, pose) in self.shapes(at) {
            let inside = dispatcher.contact(&place.inv_mul(&pose), met, own.shape(), 0.0);
            if matches!(inside, Ok(Some(contact)) if contact.dist < 0.0) {
                return false;
            }
        }
        let (between, way) = (place.inv_mul(pose), place.rotation.inverse() * delta);
        let hit = dispatcher.cast_shapes(&between, way, met, own.shape(), options);
        matches!(hit, Ok(Some(hit)) if holds(hit.normal1, self.up))
    }

    /// The first thing the hero meets from `at` along `delta`.
    fn cast(&self, at: Vector, delta: Vector) -> Option<Hit<'a>> {
        let dispatcher = self.world.narrow_phase.query_dispatcher();
        let mut first: Option<Hit<'a>> = None;
        for (own, mut pose) in self.shapes(at) {
            let options = ShapeCastOptions {
                max_time_of_impact: 1.0,
                // A little nearer than the gap: a cast along a surface the hero rests on is free.
                target_distance: self.gap * 0.925,
                stop_at_penetration: false,
                compute_impact_geometry_on_penetration: true,
            };
            let on = |handle: ColliderHandle, other: &Collider| {
                self.solid(own, other)
                    && other.parent() != self.skip
                    && (self.any_side
                        || !self.world.one_way_colliders.contains(&handle)
                        || self.lands(at, (own, &pose), delta, other, options))
            };
            let filter = QueryFilter::new().groups(own.collision_groups());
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
            // None for a long thin wall, at times: then the answer of the cast.
            let (normal, point, dist) = match contact {
                Ok(Some(contact)) => (contact.normal1, contact.point1, contact.dist),
                _ => (hit.normal1, hit.witness1, options.target_distance),
            };
            let normal = collider.position().rotation * normal;
            let point = collider.position() * point;
            // Back along `up` on a ground, so that a slope never takes the hero across.
            let along = normal.dot(self.up);
            let off = (along >= self.limit).then(|| self.up / along);
            // Out of a body that comes is the push, which a wall stops: not here.
            let push = !self.world.one_way_colliders.contains(&handle)
                && self.comes(collider, normal, point).is_some();
            let out = if push { 0.0 } else { self.gap - dist.max(0.0) };
            let back = off.unwrap_or(normal) * out;
            first = Some(Hit {
                collider,
                own,
                free: hit.time_of_impact,
                normal,
                point,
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

    /// A walk follows a ground and stops at a wall. Any other move stops on a ground. `meets`
    /// takes what a slide that moves the hero hits: a probe gives none.
    fn slide(
        &self,
        mut at: Vector,
        mut delta: Vector,
        walk: bool,
        mut meets: Option<&mut Meets>,
    ) -> Slide<'a> {
        for _ in 0..TURNS {
            if delta == Vector::ZERO {
                break;
            }
            let Some(hit) = self.cast(at, delta) else {
                return (at + delta, None);
            };
            self.stop(&hit, meets.as_deref_mut());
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
        self.slide(at, self.up * -reach, false, None)
    }

    /// The kinematic body the hero stood on before the last step, and its move at it: that of
    /// the contact times `dt`. Looks `reach` down, as far as a platform can fall in a step.
    fn carrier(&mut self, at: Vector, reach: f32, dt: f32) -> Option<(RigidBodyHandle, Vector)> {
        // A platform that rose by just the gap is flush with the hero, and a cast can miss a flush
        // face. From a gap higher it is not flush.
        [0.0, self.gap]
            .into_iter()
            .find_map(|lift| self.carrier_from(at + self.up * lift, reach, dt))
    }

    fn carrier_from(
        &mut self,
        at: Vector,
        reach: f32,
        dt: f32,
    ) -> Option<(RigidBodyHandle, Vector)> {
        // A platform that rose may hold the hero inside it now.
        self.any_side = true;
        let under = self.under(at, reach).1;
        self.any_side = false;
        let (hit, _) = under?;
        let platform = hit.collider.parent()?;
        let body = self
            .body_of(hit.collider)
            .filter(|body| body.is_kinematic())?;
        let by = body.velocity_at_point(hit.point) * dt;
        // The platform was `by` back then: the same as the hero `by` on from here. One that rose
        // also meets a hero that fell to less than its rise over it.
        let reach = (2.0 * self.gap).max(by.dot(self.up));
        let stood = self.under(at + by, reach).1?.0;
        (stood.collider.parent() == Some(platform)).then_some((platform, by))
    }

    /// Up, over and down: where the step that blocks a walk with `across` left leaves the hero.
    fn climb(&self, at: Vector, across: Vector, mut meets: Option<&mut Meets>) -> Option<Vector> {
        let up = self.up * self.step;
        // Parry's casts err near a flush face: lift a gap back from it, then reach two gaps over.
        let dir = across.normalize_or_zero();
        // The way up only makes room: the hero is never there, so it meets nothing.
        let way = self.cast(at - dir * self.gap, up);
        let lift = up * way.map_or(1.0, |hit| hit.free);
        let over = dir * across.length().max(2.0 * self.gap);
        let hit = self.cast(at + lift, over);
        let over = over * hit.as_ref().map_or(1.0, |hit| hit.free);
        let land = self.cast(at + lift + over, -lift - self.up * self.gap)?;
        // What the way over hits is met only when the hero ends up higher: a push on a high
        // wall climbs a hair and lands back.
        let raised = (land.end - at).dot(self.up) > self.gap;
        if let (Some(hit), Some(meets), true) = (&hit, meets.as_deref_mut(), raised) {
            meets.group();
            meets.add(self.world, hit.met(), true);
        }
        self.stop(&land, meets);
        // There was room to go over it: a low ceiling leaves the hero where it was.
        let height = (land.point - at).dot(self.up) - self.feet;
        let body = self.body_of(land.collider);
        let taken = height <= lift.dot(self.up) + self.gap
            && over.length() > self.gap * 0.01
            && !body.is_some_and(RigidBody::is_dynamic);
        (taken && self.ground(at, &land, true).is_some()).then_some(land.end)
    }
}

/// The 6 words of `physics_move_character`, where a kinematic body goes next, and the lists that
/// word 6 asks for.
type CharacterMove = ([u32; 6], Option<Vector>, Option<Meets>);

impl PhysicsWorld {
    /// The move of `physics_move_character`, without its writes.
    pub(crate) fn move_character(
        &self,
        slot: u32,
        (x, y, angle): (f32, f32, f32),
        numbers: [f32; 7],
    ) -> Result<CharacterMove, Physics2DError> {
        for (index, &value) in numbers.iter().enumerate() {
            let refused = !value.is_finite() || value.abs() > MAX_WORLD_EXTENT;
            // Word 6 is three bits kept as a number.
            let bits = index == 6 && (value > 7.0 || value.fract() != 0.0);
            if refused || bits || (index > 1 && value < 0.0) {
                let field = FIELDS[index];
                return Err(Physics2DError::InvalidQuery { field, value });
            }
        }
        let [dx, dy, dt, slope_limit, step, snap, was_grounded] = numbers;
        let own = self.entity_to_body.get(&slot).copied();
        let body = own.and_then(|handle| self.rigid_body_set.get(handle));
        let body = body.ok_or(Physics2DError::BodyNotFound { slot })?;
        let was = was_grounded as u32;
        // A pause takes nothing from the velocities of the pairs.
        let velocity = if dt > 0.0 {
            Vector::new(dx, dy) / dt
        } else {
            Vector::ZERO
        };
        let mut meets = Meets::new(was, velocity, self.top());
        if !body.is_kinematic() {
            return Ok(([0, COLLIDER_ID_ABSENT, 0, 0, 0, 0], None, meets));
        }
        let start = Vector::new(x, y);
        let up = self.up();
        let mut hero = Hero {
            world: self,
            body,
            angle,
            up,
            feet: 0.0,
            mid: Vector::ZERO,
            gap: 0.0,
            limit: (slope_limit.min(1.55) + 1.0e-3).cos(),
            step,
            held: was & 1 != 0 && dy * up.y <= 0.0,
            skip: own,
            dt,
            platform: None,
            any_side: false,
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
        hero.mid = bounds.center() - start;
        hero.gap = size * 0.01;
        if let Some(meets) = &mut meets {
            hero.near(start, TOUCH * hero.gap, true, meets);
        }
        let hits = meets.as_ref().map(Meets::mark);
        let mut rise = dy * up.y;
        // The carry, before its own move. A jump leaves the platform, and does not see one that
        // rose into the hero. One that rises faster than the jump still lifts it.
        let mut from = start;
        let carrier = hero.carrier(start, size, dt);
        let rides = self.gravity != Vector::ZERO;
        hero.platform = carrier.map(|(platform, _)| platform).filter(|_| rides);
        if let Some((platform, by)) = carrier {
            if rise <= 0.0 {
                hero.skip = Some(platform);
                from = hero.slide(start, by, false, meets.as_mut()).0;
                hero.skip = own;
            } else if by.dot(up) > 0.0 {
                hero.skip = Some(platform);
                if by.dot(up) > rise {
                    rise = by.dot(up);
                }
            }
        }
        let stood = hero.under(from, 2.0 * hero.gap).1.is_some();
        let (walk, rise_by) = (Vector::new(dx, 0.0), up * rise);
        let climbs = stood && rise <= 0.0;
        let mut at = hero.go(from, walk, rise_by, climbs, meets.as_mut());
        let rose = (at - from).dot(up);
        at = hero.push(at, size, climbs, meets.as_mut());
        // Down onto the ground: a snap, or back from a walk up the edge of a step.
        let listed = meets.as_ref().map(Meets::mark);
        let reach = up * -snap.max(rose);
        let (down, met) = hero.slide(at, reach, false, meets.as_mut());
        if stood && rise <= 0.0 && met.is_some() {
            at = down;
        } else if let (Some(meets), Some(listed)) = (&mut meets, listed) {
            meets.cut(listed);
        }
        let ground = hero.under(at, 2.0 * hero.gap).1.filter(|_| rise <= 0.0);
        if let Some(meets) = &mut meets {
            if let Some((hit, normal)) = &ground {
                let met = Met {
                    normal: *normal,
                    ..hit.met()
                };
                meets.ground(self, met);
            }
            if let Some(hits) = hits {
                meets.end_hits(hits);
            }
            meets.group();
            hero.near(at, NEAR * hero.gap, false, meets);
        }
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
        Ok(([grounded, slot, nx, ny, mx, my], Some(at), meets))
    }
}
