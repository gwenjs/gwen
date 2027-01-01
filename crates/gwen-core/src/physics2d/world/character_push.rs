//! The push of a 2D hero by a kinematic body that comes at it.

use super::character::{Hero, TURNS};
use super::character_meets::{Meets, Met};
use super::*;

/// The most a normal points up or down for a body to push the hero from the side.
const SIDE: f32 = 0.7;
/// The `user_data` of a body moved by `physics_move_character`: it never pushes.
const HERO: u128 = 2;

impl PhysicsWorld {
    /// Marks the body of `slot` as a hero. The mark leaves with the body.
    pub(crate) fn mark_hero(&mut self, slot: u32) {
        let body = self.entity_to_body.get(&slot);
        if let Some(body) = body.and_then(|&body| self.rigid_body_set.get_mut(body)) {
            body.user_data = HERO;
        }
    }
}

impl<'a> Hero<'a> {
    /// How far the body of `other` comes at the hero along `normal` at `point` in a step, `None`
    /// when it does not push. Only a kinematic body that no hero moves pushes. With gravity, only
    /// from the side, by its speed on the level, and never the platform that carries.
    pub(super) fn comes(&self, other: &Collider, normal: Vector, point: Vector) -> Option<f32> {
        let body = self.body_of(other);
        let body = body.filter(|body| body.is_kinematic() && body.user_data != HERO)?;
        let mut speed = body.velocity_at_point(point);
        let falls = self.world.gravity != Vector::ZERO;
        // A lift that goes up or down along the hero does not push it.
        if falls {
            speed.y = 0.0;
        }
        let by = speed.dot(normal) * self.dt;
        // Under this, a body stands still: far from the origin, its speed is rounding.
        let far = body.translation().abs().max_element();
        let still = (1.0e-3 * self.gap).max(8.0 * f32::EPSILON * far);
        let side = !falls || normal.y.abs() <= SIDE;
        (side && by > still && other.parent() != self.platform).then_some(by)
    }

    /// The body that would be the deepest in the hero at `at` after its next step: how deep, and
    /// what it meets.
    fn deepest(&self, at: Vector, size: f32) -> Option<(f32, Met<'a>)> {
        let mut first: Option<(f32, Met<'a>)> = None;
        self.around(at, size, &mut |other, own, pose| {
            let Some((normal, point, dist)) = self.apart(other, own, pose, size) else {
                return;
            };
            let Some(by) = self.comes(other, normal, point) else {
                return;
            };
            let deep = by - dist;
            if deep > 0.0 && first.as_ref().is_none_or(|first| first.0 < deep) {
                let met = Met {
                    other,
                    own,
                    normal,
                    point,
                };
                first = Some((deep, met));
            }
        });
        first
    }

    /// The way of the centre of the hero, from `from` to `to`, meets a solid not of body `but`.
    fn crosses(&self, from: Vector, to: Vector, size: f32, but: Option<RigidBodyHandle>) -> bool {
        let ray = Ray::new(from + self.mid, to - from);
        let mut crossed = false;
        self.around(from, size, &mut |wall, _, _| {
            crossed |=
                wall.parent() != but && wall.shape().intersects_ray(wall.position(), &ray, 1.0);
        });
        crossed
    }

    /// Where the bodies that come at the hero leave it: a gap from the place each will have after
    /// a step. The hero goes there by its own walk without that body, so a static wall stops it.
    pub(super) fn push(
        &mut self,
        mut at: Vector,
        size: f32,
        climbs: bool,
        mut meets: Option<&mut Meets>,
    ) -> Vector {
        let skip = self.skip;
        let level = self.world.gravity != Vector::ZERO;
        for _ in 0..TURNS {
            let Some((deep, met)) = self.deepest(at, size) else {
                break;
            };
            let (other, normal) = (met.other, met.normal);
            let listed = meets.as_ref().map(|meets| meets.mark());
            if let Some(meets) = meets.as_deref_mut() {
                meets.group();
                meets.add(self.world, met, true);
            }
            let by = deep + self.gap;
            // With gravity, on the level: far enough to go `by` along the normal.
            let way = if level {
                Vector::new(by / normal.x, 0.0)
            } else {
                normal * by
            };
            let (across, rise) = (Vector::new(way.x, 0.0), Vector::new(0.0, way.y));
            self.skip = other.parent();
            let end = self.go(at, across, rise, climbs, meets.as_deref_mut());
            self.skip = skip;
            // Parry's cast can miss a long thin wall: the hero never crosses one.
            if self.crosses(at, end, size, other.parent()) {
                // A push not taken meets nothing.
                if let (Some(meets), Some(listed)) = (meets.as_deref_mut(), listed) {
                    meets.cut(listed);
                }
                break;
            }
            let stopped = (end - at).length() < 0.01 * self.gap;
            at = end;
            if stopped {
                break;
            }
        }
        at
    }
}
