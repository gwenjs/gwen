//! The one rule by which a round character climbs a step: up, along the move of the frame, and
//! down on what is under.
//!
//! It knows neither platforms, doors, snap nor gravity: it gets a pose, a level move, how far down
//! the frame goes, and the height of the support that carries the character.

use super::character_cast::radius;
use super::character_ground::{is_loose, length};
use super::*;
use rapier3d::control::CharacterCollision;
use rapier3d::parry::query::{Ray, ShapeCastHit};

/// In metres. How far past a contact the top of a step is looked for.
const PAST: f32 = 0.005;
/// In metres. A step this much over `stepHeight` is a rounding of it.
const ROUNDING: f32 = 0.001;
/// In metres. A way free but for this is free: the rounding of a cast.
const HAIR: f32 = 1.0e-4;
/// In metres. Under this, a move is none, as to Rapier.
const NONE: f32 = 1.0e-5;
/// The part of a walk that goes into a face, under which the walk goes more along it than into it.
const BESIDE: f32 = std::f32::consts::FRAC_1_SQRT_2;
/// The part of a walk that goes into a face, over which the face is a slope that goes up.
const SLOPE: f32 = 1.0e-3;
/// The most obstacles one move meets, one after the other.
const MEETS: usize = 5;

/// What the level move of a round character does with what is ahead.
pub(super) enum Climb {
    /// Up a step: the whole move of the frame, and what it met.
    Climbed(Vector, Vec<CharacterCollision>),
    /// A slope that goes up, a wall, something too high or with no room on top: the level move that
    /// is left, to walk before any fall, and what stopped the rest.
    Level(Vector, Vec<CharacterCollision>),
    /// A dynamic body, on a flat floor and with no fall: it is pushed, and nothing goes up.
    Pushed,
    /// Nothing ahead goes up.
    Nothing,
}

/// What stops a level move.
enum Ahead {
    /// A face to walk on.
    Face,
    /// A dynamic body: it is pushed, not climbed.
    Loose,
    /// What is no step, or a step too high.
    Wall,
    /// A step to climb, with its top at this height.
    Step(f32),
}

/// What a round character climbs with.
pub(super) struct Climber<'a> {
    /// What is there.
    pub(super) all: QueryPipeline<'a>,
    /// Rapier's controller: its skin and its slope limit.
    pub(super) cc: &'a KinematicCharacterController,
    pub(super) shape: &'a dyn Shape,
    /// In metres: the `stepHeight` of the character.
    pub(super) limit: f32,
    /// Moves the shape from a pose by a level move, along the walls it meets.
    pub(super) slide: &'a dyn Fn(&Pose, Vector, &mut Vec<CharacterCollision>) -> Vector,
}

/// `normal` on the level, unit; zero for a floor or a ceiling.
fn level_of(normal: Vector) -> Vector {
    Vector::new(normal.x, 0.0, normal.z).normalize_or_zero()
}

impl Climber<'_> {
    fn cast(&self, at: &Pose, way: Vector, gap: f32) -> Option<(ColliderHandle, ShapeCastHit)> {
        let far = way.length();
        let options = ShapeCastOptions {
            target_distance: gap,
            stop_at_penetration: false,
            max_time_of_impact: far,
            compute_impact_geometry_on_penetration: true,
        };
        (far > NONE)
            .then(|| self.all.cast_shape(at, way / far, self.shape, options))
            .flatten()
    }

    /// What `hit` is for a character carried by a support of height `floor`.
    fn ahead(&self, floor: f32, handle: ColliderHandle, hit: &ShapeCastHit) -> Ahead {
        let normal = hit.normal1;
        let walkable = self.cc.max_slope_climb_angle.cos();
        let into = Vector::ZERO - level_of(normal);
        if is_loose(&self.all, handle) {
            return Ahead::Loose;
        }
        if into == Vector::ZERO && normal.y > 0.0 {
            return Ahead::Face;
        }
        // The top just past the contact, seen from over the highest step.
        let mut above = hit.witness1 + into * PAST;
        let edge = above.y;
        above.y = floor + self.limit + 2.0 * ROUNDING;
        if into == Vector::ZERO || above.y < edge {
            return Ahead::Wall;
        }
        let down = Ray::new(above, -Vector::Y);
        let far = above.y - edge + self.limit.max(PAST);
        let found = self.all.cast_ray_and_get_normal(&down, far, true);
        let Some((top_of, top)) = found.filter(|(_, top)| top.time_of_impact > 0.0) else {
            return Ahead::Wall;
        };
        let height = above.y - top.time_of_impact;
        if top.normal.y < walkable || is_loose(&self.all, top_of) {
            return Ahead::Wall;
        }
        // The top is the face that stops the move: a slope, not an edge.
        let level = level_of(top.normal) == Vector::ZERO;
        if !level && top.normal.dot(normal) > 1.0 - 1.0e-5 {
            return Ahead::Face;
        }
        if height - floor > self.limit + ROUNDING {
            return Ahead::Wall;
        }
        Ahead::Step(height)
    }

    /// Up over the step of height `top` that `hit` met, along `way`, then down by the climb and by
    /// `fall`. Where that ends, and the height of the step. `None` when there is no room there.
    fn over(
        &self,
        at: &Pose,
        (floor, mut top): (f32, f32),
        (way, fall): (Vector, f32),
        hit: &ShapeCastHit,
        hits: &mut Vec<CharacterCollision>,
    ) -> Option<(Pose, f32)> {
        let skin = length(self.cc.offset);
        let foot = self.shape.compute_aabb(at).mins.y;
        // Where the edge is a place to stand: the round bottom rests on it at the slope limit.
        let into = Vector::ZERO - level_of(hit.normal1);
        let level = |y: f32| (1.0 - y * y).max(0.0).sqrt();
        let stand = level(self.cc.max_slope_climb_angle.cos());
        // From here to the contact, then as far as that place.
        let mut room = way.normalize_or_zero().dot(into).max(0.0) * hit.time_of_impact
            + (radius(self.shape) + skin) * (level(hit.normal1.y) - stand);
        let mut over = *at;
        for _ in 0..MEETS {
            let lift = (top + skin + HAIR - foot).max(0.0);
            // A dynamic body is in the way of no climb: it is pushed.
            let mut solid = Climber { ..*self };
            solid.all.filter.flags |= QueryFilterFlags::EXCLUDE_DYNAMIC;
            let roof = solid.cast(at, Vector::Y * lift, 0.0);
            if roof.is_some_and(|(_, hit)| hit.time_of_impact < lift - 2.0 * HAIR) {
                return None;
            }
            over.translation.y = at.translation.y + lift;
            // The next step on the way is no wall behind this one.
            let next = |way: Vector, floor: f32| {
                let (handle, hit) = solid.cast(&over, way, skin)?;
                Some(match solid.ahead(floor, handle, &hit) {
                    Ahead::Step(top) => Some(top),
                    Ahead::Face => return None,
                    _ => None,
                })
            };
            if room > 0.0 && next(into * room, top) == Some(None) {
                return None;
            }
            room = 0.0;
            // Against the next step already: over both.
            match next(way, floor) {
                Some(Some(higher)) if higher > top => top = higher,
                _ => break,
            }
        }

        let mut end = over;
        end.translation += (self.slide)(&over, way, hits);
        let down = over.translation.y - at.translation.y + fall;
        let under = self.cast(&end, -Vector::Y * down, skin);
        end.translation.y -= under.map_or(down, |(_, hit)| hit.time_of_impact);
        Some((end, top))
    }

    /// Up the step of height `top` that `hit` met, and up the next ones the same move meets.
    fn up(
        &self,
        at: &Pose,
        (mut floor, mut top): (f32, f32),
        (mut way, fall): (Vector, f32),
        hit: &ShapeCastHit,
        hits: &mut Vec<CharacterCollision>,
    ) -> Option<Vector> {
        let (mut end, mut hit) = (*at, *hit);
        for turn in 0..MEETS {
            let Some((next, on)) = self.over(&end, (floor, top), (way, fall), &hit, hits) else {
                return (turn > 0).then_some(end.translation - at.translation);
            };
            let moved = next.translation - end.translation;
            way -= Vector::new(moved.x, 0.0, moved.z);
            end = next;
            floor = on;
            // The step it stands on now carries it: the next one counts from there.
            let ahead = self.cast(&end, way, length(self.cc.offset));
            let Some((handle, met)) = ahead.filter(|_| moved.length() > NONE) else {
                break;
            };
            let Ahead::Step(higher) = self.ahead(floor, handle, &met) else {
                break;
            };
            (top, hit) = (higher, met);
        }
        Some(end.translation - at.translation)
    }

    /// Takes the character at `at` along the level move `level`. The support that carries it is at
    /// the height `floor`, and is `flat` when nothing there needs a fall. With no `carried`, nothing
    /// carries it and no step is one. `fall` is how far down the frame goes.
    pub(super) fn climb(
        &self,
        at: &Pose,
        (floor, flat, carried): (f32, bool, bool),
        level: Vector,
        fall: f32,
    ) -> Climb {
        let skin = length(self.cc.offset);
        // What is looked along, without what a wall takes of it, and what is left of the move.
        let (mut way, mut left) = (level, level);
        // The slope the walk goes up, and a step beside the walk.
        let mut slope: Option<Vector> = None;
        let mut beside: Option<(Vector, f32, ShapeCastHit)> = None;
        let mut hits = Vec::new();
        for _ in 0..MEETS {
            // On a slope, along it: what stands on it is met too.
            let rise = slope.map_or(0.0, |n| -way.dot(n) / n.y);
            let look = way + Vector::Y * rise;
            let Some((handle, hit)) = self.cast(at, look, skin) else {
                break;
            };
            let normal = level_of(hit.normal1);
            let into = -way.dot(normal);
            match self.ahead(floor, handle, &hit) {
                Ahead::Loose if flat && fall <= NONE => return Climb::Pushed,
                Ahead::Loose => return Climb::Nothing,
                // Less than that is the noise of a flat floor of triangles.
                Ahead::Face if slope.is_none() && into > SLOPE * way.length() => {
                    slope = Some(hit.normal1);
                    continue;
                }
                Ahead::Face => break,
                Ahead::Wall => {}
                Ahead::Step(_) if !carried => {}
                Ahead::Step(top) if into < BESIDE * way.length() => {
                    beside = beside.or(Some((way, top, hit)));
                }
                Ahead::Step(top) => {
                    if let Some(end) = self.up(at, (floor, top), (way, fall), &hit, &mut hits) {
                        return Climb::Climbed(end, hits);
                    }
                }
            }
            // Along it already: it stops nothing.
            if into <= 0.0 {
                break;
            }
            // As far as the contact, then along it.
            let short = 1.0 - (hit.time_of_impact / look.length()).min(1.0);
            left -= normal * left.dot(normal).min(0.0) * short;
            let mut character_pos = *at;
            character_pos.translation += look.normalize_or_zero() * hit.time_of_impact;
            hits.push(CharacterCollision {
                handle,
                character_pos,
                translation_applied: character_pos.translation - at.translation,
                translation_remaining: level * short,
                hit,
            });
            way += normal * into;
        }
        // Beside a walk to a slope, their width ahead, a step is a wall: the slope is the way up.
        if beside.is_some() && slope.is_none() {
            let far = way.normalize_or_zero() * 2.0 * radius(self.shape);
            let met = self.cast(at, far, skin);
            slope = met.and_then(|(handle, hit)| {
                let goes_up = way.dot(hit.normal1) < -SLOPE * way.length();
                let face = matches!(self.ahead(floor, handle, &hit), Ahead::Face);
                (goes_up && face).then_some(hit.normal1)
            });
        }
        if let Some((way, top, hit)) = beside.filter(|_| slope.is_none()) {
            let mut met = Vec::new();
            if let Some(end) = self.up(at, (floor, top), (way, fall), &hit, &mut met) {
                return Climb::Climbed(end, met);
            }
        }
        match hits.is_empty() && slope.is_none() && !flat {
            true => Climb::Nothing,
            false => Climb::Level(left, hits),
        }
    }
}
